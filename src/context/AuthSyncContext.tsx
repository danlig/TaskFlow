import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ApiError, api, setApiUnauthorizedHandler, type RegisterResponse } from '../api/client';
import { db, onLocalDataMutated, resetLocalDatabaseForLogout } from '../db/database';
import { performIncrementalSync, performInitialLoginSync } from '../db/syncEngine';
import type { AuthUser } from '../types/todo';
import { useToast } from './ToastContext';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

interface AuthSyncContextValue {
  user: AuthUser | null;
  hasUsers: boolean;
  authLoading: boolean;
  isOnline: boolean;
  syncStatus: SyncStatus;
  syncError: string | null;
  lastSyncedAt: number | null;
  pendingCount: number;
  pendingAdminCount: number;
  login: (username: string, password: string) => Promise<AuthUser>;
  register: (username: string, password: string) => Promise<RegisterResponse>;
  logout: (force?: boolean) => Promise<{ ok: boolean; needsConfirmOffline?: boolean }>;
  logoutAll: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<AuthUser>;
  syncNow: () => Promise<void>;
  refreshAdminCount: () => Promise<void>;
}

const AuthSyncContext = createContext<AuthSyncContextValue | null>(null);

export const AuthSyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { showToast } = useToast();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [hasUsers, setHasUsers] = useState(true);
  const [authLoading, setAuthLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [pendingAdminCount, setPendingAdminCount] = useState(0);

  const pendingCount = useLiveQuery(() => db.syncOutbox.count(), []) ?? 0;

  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;
  const debounceTimerRef = useRef<number | null>(null);

  const persistMetaUser = useCallback(async (u: AuthUser) => {
    const existing = await db.syncMeta.get('state');
    if (existing && existing.userId === u.id) {
      await db.syncMeta.put({ ...existing, user: u });
    }
  }, []);

  const refreshAdminCount = useCallback(async () => {
    const current = userRef.current;
    if (!current || current.role !== 'admin') {
      setPendingAdminCount(0);
      return;
    }
    try {
      const res = await api.adminGetUsers();
      setPendingAdminCount(res.pendingCount);
    } catch {
      // Ignore transient errors when refreshing badge
    }
  }, []);

  const runSyncForUser = useCallback(
    async (targetUser: AuthUser, isInitial = false) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }
      setSyncStatus('syncing');
      setSyncError(null);
      try {
        const meta = await db.syncMeta.get('state');
        const syncedAt =
          isInitial || !meta || meta.userId !== targetUser.id
            ? await performInitialLoginSync(targetUser.id)
            : await performIncrementalSync(targetUser.id);
        await persistMetaUser(targetUser);
        setLastSyncedAt(syncedAt);
        setSyncStatus('synced');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setSyncStatus('offline');
        } else {
          setSyncStatus('error');
          setSyncError(err instanceof Error ? err.message : 'Errore di sincronizzazione');
        }
      }
    },
    [persistMetaUser]
  );

  const syncNow = useCallback(async () => {
    const current = userRef.current;
    if (!current) return;
    await runSyncForUser(current, false);
  }, [runSyncForUser]);

  const handlePassiveSessionExpired = useCallback(
    async (toastMessage?: string) => {
      const [outboxCount, meta] = await Promise.all([
        db.syncOutbox.count(),
        db.syncMeta.get('state'),
      ]);
      const hasUnsynced = outboxCount > 0 || Boolean(meta?.pendingReplaceAll);

      if (hasUnsynced) {
        setUser(null);
        setPendingAdminCount(0);
        setSyncStatus('error');
        setSyncError('Sessione scaduta: riaccedi per sincronizzare le modifiche offline');
        showToast({
          message:
            'Sessione scaduta: le tue modifiche offline sono al sicuro. Accedi per sincronizzarle.',
        });
        return;
      }

      await resetLocalDatabaseForLogout();
      setUser(null);
      setPendingAdminCount(0);
      setSyncStatus('idle');
      setLastSyncedAt(null);
      if (toastMessage) {
        showToast({ message: toastMessage });
      }
    },
    [showToast]
  );

  // Handle 401 session expiration/revocation globally
  useEffect(() => {
    setApiUnauthorizedHandler(() => {
      if (!userRef.current) return;
      void handlePassiveSessionExpired('Sessione scaduta o revocata. Dati locali reimpostati.');
    });
    return () => setApiUnauthorizedHandler(null);
  }, [handlePassiveSessionExpired]);

  // Bootstrap auth status on mount with instant offline-first hydration
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      const cachedMeta = await db.syncMeta.get('state');
      if (cancelled) return;

      if (cachedMeta?.user) {
        setUser(cachedMeta.user);
        setLastSyncedAt(cachedMeta.lastSyncedAt);
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus(cachedMeta?.user ? 'offline' : 'idle');
        setAuthLoading(false);
        return;
      }

      try {
        const status = await api.getAuthStatus();
        if (cancelled) return;
        setHasUsers(status.hasUsers);

        if (status.authenticated && status.user) {
          setUser(status.user);
          await runSyncForUser(status.user, false);
          if (status.user.role === 'admin') {
            void refreshAdminCount();
          }
        } else {
          if (cachedMeta) {
            await handlePassiveSessionExpired();
          } else {
            setUser(null);
            setSyncStatus('idle');
          }
        }
      } catch {
        if (cancelled) return;
        if (cachedMeta?.user) {
          setUser(cachedMeta.user);
          setLastSyncedAt(cachedMeta.lastSyncedAt);
          setSyncStatus('offline');
        } else {
          setUser(null);
          setSyncStatus('idle');
        }
      } finally {
        if (!cancelled) {
          setAuthLoading(false);
        }
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [handlePassiveSessionExpired, refreshAdminCount, runSyncForUser]);

  // Debounced push when local data mutates
  useEffect(() => {
    return onLocalDataMutated(() => {
      if (!userRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void syncNow();
      }, 600);
    });
  }, [syncNow]);

  // Online/offline, focus/visibility, and periodic 30s background sync
  useEffect(() => {
    const handleOnline = async () => {
      setIsOnline(true);
        if (userRef.current) {
        try {
          const status = await api.getAuthStatus();
          if (status.authenticated && status.user) {
            setUser(status.user);
            await runSyncForUser(status.user, false);
            if (status.user.role === 'admin') void refreshAdminCount();
          } else {
            await handlePassiveSessionExpired('Sessione scaduta.');
          }
        } catch {
          await syncNow();
        }
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      if (userRef.current) {
        setSyncStatus('offline');
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && userRef.current && navigator.onLine) {
        void syncNow();
        if (userRef.current.role === 'admin') {
          void refreshAdminCount();
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('pageshow', handleVisibility);
    document.addEventListener('visibilitychange', handleVisibility);

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && userRef.current && navigator.onLine) {
        void syncNow();
        if (userRef.current.role === 'admin') {
          void refreshAdminCount();
        }
      }
    }, 30_000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pageshow', handleVisibility);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(interval);
    };
  }, [handlePassiveSessionExpired, refreshAdminCount, runSyncForUser, syncNow]);

  const login = useCallback(
    async (username: string, password: string): Promise<AuthUser> => {
      const res = await api.login(username, password);
      const existingMeta = await db.syncMeta.get('state');
      if (existingMeta?.userId && existingMeta.userId !== res.user.id) {
        await resetLocalDatabaseForLogout();
      }
      setUser(res.user);
      setHasUsers(true);
      await runSyncForUser(res.user, true);
      if (res.user.role === 'admin') {
        void refreshAdminCount();
      } else {
        setPendingAdminCount(0);
      }
      return res.user;
    },
    [refreshAdminCount, runSyncForUser]
  );

  const register = useCallback(
    async (username: string, password: string): Promise<RegisterResponse> => {
      const res = await api.register(username, password);
      setHasUsers(true);
      if (!res.pending) {
        setUser(res.user);
        await runSyncForUser(res.user, true);
        if (res.user.role === 'admin') {
          void refreshAdminCount();
        }
      }
      return res;
    },
    [refreshAdminCount, runSyncForUser]
  );

  const logout = useCallback(
    async (force = false): Promise<{ ok: boolean; needsConfirmOffline?: boolean }> => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const current = userRef.current;
      if (current && !force) {
        const meta = await db.syncMeta.get('state');
        const outboxCount = await db.syncOutbox.count();
        const hasPending = outboxCount > 0 || Boolean(meta?.pendingReplaceAll);

        if (hasPending) {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            return { ok: false, needsConfirmOffline: true };
          }
          try {
            await performIncrementalSync(current.id);
          } catch {
            return { ok: false, needsConfirmOffline: true };
          }
        }
      }

      try {
        await api.logout();
      } catch {
        // Proceed with local cleanup even if offline
      }

      await resetLocalDatabaseForLogout();
      setUser(null);
      setPendingAdminCount(0);
      setSyncStatus('idle');
      setSyncError(null);
      setLastSyncedAt(null);
      return { ok: true };
    },
    []
  );

  const logoutAll = useCallback(async (): Promise<void> => {
    const current = userRef.current;
    if (current && navigator.onLine) {
      try {
        await performIncrementalSync(current.id);
      } catch {
        // Ignore if sync fails before revoking all sessions
      }
    }
    await api.logoutAll();
    await resetLocalDatabaseForLogout();
    setUser(null);
    setPendingAdminCount(0);
    setSyncStatus('idle');
    setSyncError(null);
    setLastSyncedAt(null);
  }, []);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<AuthUser> => {
      const res = await api.changePassword(currentPassword, newPassword);
      setUser(res.user);
      await persistMetaUser(res.user);
      return res.user;
    },
    [persistMetaUser]
  );

  return (
    <AuthSyncContext.Provider
      value={{
        user,
        hasUsers,
        authLoading,
        isOnline,
        syncStatus,
        syncError,
        lastSyncedAt,
        pendingCount,
        pendingAdminCount,
        login,
        register,
        logout,
        logoutAll,
        changePassword,
        syncNow,
        refreshAdminCount,
      }}
    >
      {children}
    </AuthSyncContext.Provider>
  );
};

export function useAuthSync(): AuthSyncContextValue {
  const ctx = useContext(AuthSyncContext);
  if (!ctx) {
    throw new Error('useAuthSync must be used inside AuthSyncProvider');
  }
  return ctx;
}
