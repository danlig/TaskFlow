import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ApiError, api, setApiUnauthorizedHandler, type RegisterResponse } from '../api/client';
import {
  RealtimeSocketClient,
  type RealtimeServerMessage,
  type RoomOnlineUser,
} from '../api/realtimeClient';
import { db, onLocalDataMutated, resetLocalDatabaseForLogout } from '../db/database';
import {
  applyRealtimeItemsPatch,
  collectPendingRealtimeItems,
  performIncrementalSync,
  performInitialLoginSync,
} from '../db/syncEngine';
import type { AuthUser } from '../types/todo';
import { useToast } from './ToastContext';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface ActiveProjectRoom {
  ownerId: string;
  projectId: string;
}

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
  realtimeConnected: boolean;
  activeRoomUsers: RoomOnlineUser[];
  setActiveProjectRoom: (room: ActiveProjectRoom | null) => void;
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
  const [activeProjectRoom, setActiveProjectRoomState] = useState<ActiveProjectRoom | null>(null);
  const [userWsConnected, setUserWsConnected] = useState(false);
  const [projectWsConnected, setProjectWsConnected] = useState(false);
  const [activeRoomUsers, setActiveRoomUsers] = useState<RoomOnlineUser[]>([]);

  const pendingCount = useLiveQuery(() => db.syncOutbox.count(), []) ?? 0;

  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;
  const activeProjectRoomRef = useRef<ActiveProjectRoom | null>(null);
  activeProjectRoomRef.current = activeProjectRoom;
  const debounceTimerRef = useRef<number | null>(null);
  const realtimeTimerRef = useRef<number | null>(null);
  const userSocketRef = useRef<RealtimeSocketClient | null>(null);
  const projectSocketRef = useRef<RealtimeSocketClient | null>(null);
  const lastSentRealtimeRef = useRef<Map<string, number>>(new Map());

  const realtimeConnected = userWsConnected || projectWsConnected;

  const setActiveProjectRoom = useCallback((room: ActiveProjectRoom | null) => {
    setActiveProjectRoomState((prev) => {
      if (!prev && !room) return prev;
      if (prev && room && prev.ownerId === room.ownerId && prev.projectId === room.projectId) {
        return prev;
      }
      return room;
    });
  }, []);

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
      userSocketRef.current?.disconnect();
      userSocketRef.current = null;
      projectSocketRef.current?.disconnect();
      projectSocketRef.current = null;
      lastSentRealtimeRef.current.clear();
      setUserWsConnected(false);
      setProjectWsConnected(false);
      setActiveRoomUsers([]);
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

  const handleRealtimeMessage = useCallback(
    (msg: RealtimeServerMessage, source: 'user' | 'project') => {
      const current = userRef.current;
      if (!current) return;

      if (msg.type === 'CONNECTED') {
        if (source === 'project') {
          setActiveRoomUsers(msg.onlineUsers ?? []);
          if (msg.snapshot && msg.snapshot.length > 0) {
            void applyRealtimeItemsPatch(msg.snapshot, current.id).then((res) => {
              if (res.applied > 0) {
                setLastSyncedAt(Date.now());
              }
              if (res.needsFullSync) {
                void syncNow();
              }
            });
          }
        }
        return;
      }

      if (msg.type === 'PRESENCE') {
        if (source === 'project') {
          setActiveRoomUsers(msg.onlineUsers ?? []);
        }
        return;
      }

      if (msg.type === 'ITEMS_PATCH') {
        if (msg.items.length === 0) return;
        void applyRealtimeItemsPatch(msg.items, current.id, msg.actor).then((res) => {
          if (res.applied > 0) {
            setLastSyncedAt(Date.now());
          }
          if (res.needsFullSync) {
            void syncNow();
          }
        });
        return;
      }

      if (msg.type === 'SYNC_REQUIRED') {
        void syncNow();
        if (current.role === 'admin') {
          void refreshAdminCount();
        }
      }
    },
    [refreshAdminCount, syncNow]
  );

  // Maintain UserRoom WebSocket for instant multi-device & cross-project push
  useEffect(() => {
    if (!user || !isOnline) {
      userSocketRef.current?.disconnect();
      userSocketRef.current = null;
      setUserWsConnected(false);
      return;
    }

    const client = new RealtimeSocketClient({
      path: '/api/realtime/user/ws',
      onMessage: (msg) => handleRealtimeMessage(msg, 'user'),
      onStateChange: (state) => {
        setUserWsConnected(state === 'connected');
      },
    });
    userSocketRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      if (userSocketRef.current === client) {
        userSocketRef.current = null;
      }
      setUserWsConnected(false);
    };
  }, [handleRealtimeMessage, isOnline, user?.id]);

  // Maintain ProjectRoom WebSocket for active collaborative project (<20ms card sync & presence)
  useEffect(() => {
    if (!user || !isOnline || !activeProjectRoom) {
      projectSocketRef.current?.disconnect();
      projectSocketRef.current = null;
      setProjectWsConnected(false);
      setActiveRoomUsers([]);
      return;
    }

    const path = `/api/realtime/projects/${encodeURIComponent(
      activeProjectRoom.ownerId
    )}/${encodeURIComponent(activeProjectRoom.projectId)}/ws`;

    const client = new RealtimeSocketClient({
      path,
      onMessage: (msg) => handleRealtimeMessage(msg, 'project'),
      onStateChange: (state) => {
        setProjectWsConnected(state === 'connected');
        if (state !== 'connected') {
          setActiveRoomUsers([]);
        }
      },
    });
    projectSocketRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      if (projectSocketRef.current === client) {
        projectSocketRef.current = null;
      }
      setProjectWsConnected(false);
      setActiveRoomUsers([]);
    };
  }, [
    activeProjectRoom?.ownerId,
    activeProjectRoom?.projectId,
    handleRealtimeMessage,
    isOnline,
    user?.id,
  ]);

  // Fast WS push (40ms micro-coalesce) + durable D1 flush (250ms debounce) on local Dexie mutations
  useEffect(() => {
    return onLocalDataMutated(() => {
      const current = userRef.current;
      if (!current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }

      if (realtimeTimerRef.current !== null) {
        window.clearTimeout(realtimeTimerRef.current);
      }
      realtimeTimerRef.current = window.setTimeout(() => {
        realtimeTimerRef.current = null;
        const activeUser = userRef.current;
        if (!activeUser) return;
        const userSock = userSocketRef.current;
        const projSock = projectSocketRef.current;
        const userOpen = Boolean(userSock?.isConnected());
        const projOpen = Boolean(projSock?.isConnected());
        if (!userOpen && !projOpen) return;

        void collectPendingRealtimeItems().then((pendingItems) => {
          if (pendingItems.length === 0) return;

          const freshItems = pendingItems.filter((item) => {
            const key = `${item.entityType}:${item.id}`;
            const prevTs = lastSentRealtimeRef.current.get(key) ?? -1;
            return item.updatedAt > prevTs;
          });
          if (freshItems.length === 0) return;

          const activeRoom = activeProjectRoomRef.current;
          const projectRoomItems: typeof freshItems = [];
          const otherItems: typeof freshItems = [];

          for (const item of freshItems) {
            const itemOwner = item.projectOwnerId ?? activeUser.id;
            const itemProjId =
              item.entityType === 'project'
                ? item.id
                : typeof item.data?.projectId === 'string'
                  ? item.data.projectId
                  : null;
            const belongsToActiveProject = Boolean(
              activeRoom &&
                projOpen &&
                itemOwner === activeRoom.ownerId &&
                (item.entityType === 'task' ||
                  item.entityType === 'section' ||
                  item.entityType === 'project') &&
                itemProjId === activeRoom.projectId
            );

            if (belongsToActiveProject) {
              projectRoomItems.push(item);
            } else {
              otherItems.push(item);
            }
          }

          if (projectRoomItems.length > 0 && projSock?.sendUpsertItems(projectRoomItems)) {
            for (const item of projectRoomItems) {
              lastSentRealtimeRef.current.set(`${item.entityType}:${item.id}`, item.updatedAt);
            }
          }
          if (otherItems.length > 0 && userSock?.sendUpsertItems(otherItems)) {
            for (const item of otherItems) {
              lastSentRealtimeRef.current.set(`${item.entityType}:${item.id}`, item.updatedAt);
            }
          }
        });
      }, 40);

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void syncNow();
      }, 250);
    });
  }, [syncNow]);

  // Online/offline, focus/visibility, and adaptive periodic background sync (120s when WS live, 30s fallback)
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

    const pollIntervalMs = realtimeConnected ? 120_000 : 30_000;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && userRef.current && navigator.onLine) {
        void syncNow();
        if (userRef.current.role === 'admin') {
          void refreshAdminCount();
        }
      }
    }, pollIntervalMs);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pageshow', handleVisibility);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(interval);
    };
  }, [handlePassiveSessionExpired, realtimeConnected, refreshAdminCount, runSyncForUser, syncNow]);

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
      if (realtimeTimerRef.current !== null) {
        window.clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = null;
      }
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
      userSocketRef.current?.disconnect();
      userSocketRef.current = null;
      projectSocketRef.current?.disconnect();
      projectSocketRef.current = null;
      lastSentRealtimeRef.current.clear();
      setUserWsConnected(false);
      setProjectWsConnected(false);
      setActiveRoomUsers([]);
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
    userSocketRef.current?.disconnect();
    userSocketRef.current = null;
    projectSocketRef.current?.disconnect();
    projectSocketRef.current = null;
    lastSentRealtimeRef.current.clear();
    setUserWsConnected(false);
    setProjectWsConnected(false);
    setActiveRoomUsers([]);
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
        realtimeConnected,
        activeRoomUsers,
        setActiveProjectRoom,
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
