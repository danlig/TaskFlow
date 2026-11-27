import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  Shield,
  UserPlus,
  X,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { useAuthSync } from '../context/AuthSyncContext';
import { useToast } from '../context/ToastContext';
import { BottomSheet } from './BottomSheet';

interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenAdmin: () => void;
}

function formatSyncTime(ts: number | null): string {
  if (!ts) return 'Mai';
  try {
    return new Date(ts).toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Adesso';
  }
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  onClose,
  onOpenAdmin,
}) => {
  const { showToast } = useToast();
  const {
    user,
    hasUsers,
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
  } = useAuthSync();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingRegisteredUsername, setPendingRegisteredUsername] = useState<string | null>(null);

  const [showChangePw, setShowChangePw] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmNewPw, setConfirmNewPw] = useState('');
  const [pwLoading, setPwLoading] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const [offlineLogoutConfirm, setOfflineLogoutConfirm] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFormError(null);
      setPwError(null);
      setOfflineLogoutConfirm(false);
      setShowChangePw(Boolean(user?.mustChangePassword));
    }
  }, [isOpen, user?.mustChangePassword]);

  if (!isOpen) return null;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanUsername = username.trim();
    if (!cleanUsername) {
      setFormError('Inserisci uno username.');
      return;
    }
    if (password.length < 8) {
      setFormError('La password deve contenere almeno 8 caratteri.');
      return;
    }

    if (mode === 'register' && password !== confirmPassword) {
      setFormError('Le password non coincidono.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const loggedUser = await login(cleanUsername, password);
        setPassword('');
        setConfirmPassword('');
        showToast({
          message: `Accesso effettuato come @${loggedUser.username} · Dati sincronizzati`,
        });
        if (!loggedUser.mustChangePassword) {
          onClose();
        }
      } else {
        const res = await register(cleanUsername, password);
        setPassword('');
        setConfirmPassword('');
        if (res.pending) {
          setPendingRegisteredUsername(res.username);
        } else {
          showToast({
            message: `Account admin @${res.user.username} creato e sincronizzato`,
          });
          onClose();
        }
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError('Impossibile contattare il server. Controlla la connessione.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    if (newPw.length < 8) {
      setPwError('La nuova password deve avere almeno 8 caratteri.');
      return;
    }
    if (newPw !== confirmNewPw) {
      setPwError('Le nuove password non coincidono.');
      return;
    }

    setPwLoading(true);
    try {
      await changePassword(currentPw, newPw);
      setCurrentPw('');
      setNewPw('');
      setConfirmNewPw('');
      setShowChangePw(false);
      showToast({ message: 'Password aggiornata con successo' });
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Errore nel cambio password');
    } finally {
      setPwLoading(false);
    }
  };

  const handleLogoutClick = async (force = false) => {
    const res = await logout(force);
    if (res.needsConfirmOffline) {
      setOfflineLogoutConfirm(true);
      return;
    }
    setOfflineLogoutConfirm(false);
    showToast({ message: 'Disconnesso · Dati locali puliti' });
    onClose();
  };

  const handleLogoutAllClick = async () => {
    if (
      !window.confirm(
        'Disconnettere tutte le sessioni attive su tutti i dispositivi? Questo dispositivo tornerà in modalità anonima locale.'
      )
    ) {
      return;
    }
    try {
      await logoutAll();
      showToast({ message: 'Tutte le sessioni sono state revocate' });
      onClose();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore durante la disconnessione',
      });
    }
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="md:max-w-md"
      panelClassName="p-5 pt-0 md:pt-5"
    >
      <div className="overflow-y-auto pt-1 md:pt-0">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold">
            {user ? 'Account e sincronizzazione' : 'Accedi o crea account'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!user ? (
          pendingRegisteredUsername ? (
            <div className="space-y-4 text-sm">
              <div className="rounded-xl border border-[#058527]/30 bg-[#058527]/10 p-4">
                <div className="flex items-center gap-2 font-semibold text-[#058527] dark:text-[#4BB543]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Richiesta inviata per @{pendingRegisteredUsername}
                </div>
                <p className="mt-1.5 text-xs text-[#444444] dark:text-[#CCCCCC]">
                  L’account è stato creato ma deve essere approvato dall’amministratore prima di poter
                  accedere. Nel frattempo puoi continuare a usare TaskFlow in locale.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingRegisteredUsername(null);
                    setMode('login');
                  }}
                  className="flex-1 rounded-xl border border-[#E0E0E0] py-2.5 text-xs font-semibold hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
                >
                  Vai al login
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingRegisteredUsername(null);
                    onClose();
                  }}
                  className="flex-1 rounded-xl bg-[#DC4C3E] py-2.5 text-xs font-semibold text-white hover:bg-[#C53727]"
                >
                  Continua in locale
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 rounded-xl bg-[#F3F2EF] p-1 dark:bg-[#2E2E2E]">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setFormError(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                    mode === 'login'
                      ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-[#EDEDED]'
                      : 'text-[#666666] dark:text-[#AAAAAA]'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Accedi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setFormError(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                    mode === 'register'
                      ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-[#EDEDED]'
                      : 'text-[#666666] dark:text-[#AAAAAA]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Registrati
                </button>
              </div>

              <div className="rounded-xl bg-[#F8F7F4] p-3 text-xs text-[#555555] dark:bg-[#2C2C2C] dark:text-[#BBBBBB]">
                {mode === 'login'
                  ? 'Puoi usare TaskFlow anche senza account. Quando accedi, i tuoi dati reali locali vengono uniti e sincronizzati automaticamente su tutti i dispositivi.'
                  : !hasUsers
                    ? 'Nessun account presente: il primo account registrato verrà attivato subito come Amministratore.'
                    : 'Crea un account con username e password. I nuovi account richiedono l’approvazione dell’amministratore.'}
              </div>

              {!isOnline && (
                <div className="flex items-center gap-2 rounded-xl border border-[#EB8909]/40 bg-[#EB8909]/10 px-3 py-2.5 text-xs text-[#9C5700] dark:text-[#FFC069]">
                  <CloudOff className="h-4 w-4 shrink-0" />
                  <span>
                    Sei offline: TaskFlow continua a funzionare in locale per attività, progetti e abitudini. L’accesso all’account richiede una connessione internet.
                  </span>
                </div>
              )}

              <form onSubmit={handleAuthSubmit} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#555555] dark:text-[#BBBBBB]">
                    Username
                  </label>
                  <input
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="es. daniele"
                    className="w-full rounded-xl border border-[#E0E0E0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[#555555] dark:text-[#BBBBBB]">
                    Password
                  </label>
                  <input
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimo 8 caratteri"
                    className="w-full rounded-xl border border-[#E0E0E0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  />
                </div>

                {mode === 'register' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#555555] dark:text-[#BBBBBB]">
                      Conferma password
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Ripeti la password"
                      className="w-full rounded-xl border border-[#E0E0E0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                    />
                  </div>
                )}

                {formError && (
                  <div className="rounded-xl border border-[#D1453B]/30 bg-[#D1453B]/10 px-3 py-2 text-xs text-[#D1453B] dark:text-[#FF7A6E]">
                    {formError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#DC4C3E] py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#C53727] disabled:opacity-60"
                >
                  {submitting && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                  {mode === 'login' ? 'Accedi e sincronizza' : 'Crea account'}
                </button>
              </form>
            </div>
          )
        ) : (
          <div className="space-y-4 text-sm">
            {/* Profilo e stato sync */}
            <div className="rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold">@{user.username}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        user.role === 'admin'
                          ? 'bg-[#DC4C3E]/15 text-[#DC4C3E] dark:text-[#FF7A6E]'
                          : 'bg-[#246FE0]/15 text-[#246FE0] dark:text-[#6EA8FF]'
                      }`}
                    >
                      {user.role === 'admin' ? 'Admin' : 'Utente'}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-[#666666] dark:text-[#AAAAAA]">
                    {syncStatus === 'syncing' ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#246FE0]" />
                        <span>Sincronizzazione in corso...</span>
                      </>
                    ) : syncStatus === 'offline' ? (
                      <>
                        <CloudOff className="h-3.5 w-3.5 text-[#EB8909]" />
                        <span>
                          Offline{pendingCount > 0 ? ` · ${pendingCount} modifiche in coda` : ''}
                        </span>
                      </>
                    ) : syncStatus === 'error' ? (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5 text-[#D1453B]" />
                        <span className="text-[#D1453B] dark:text-[#FF7A6E]">
                          {syncError ?? 'Errore sync'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Cloud className="h-3.5 w-3.5 text-[#058527] dark:text-[#4BB543]" />
                        <span>Sincronizzato · {formatSyncTime(lastSyncedAt)}</span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={syncStatus === 'syncing'}
                  onClick={() => void syncNow()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E0E0E0] px-2.5 py-1.5 text-xs font-semibold hover:bg-[#F5F5F5] disabled:opacity-50 dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                  Sincronizza
                </button>
              </div>
            </div>

            {user.mustChangePassword && (
              <div className="rounded-xl border border-[#EB8909]/40 bg-[#EB8909]/10 p-3 text-xs text-[#9C5700] dark:text-[#FFC069]">
                Stai usando una password temporanea impostata dall’amministratore. Imposta una nuova
                password personale qui sotto.
              </div>
            )}

            {user.role === 'admin' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAdmin();
                }}
                className="flex w-full items-center justify-between rounded-xl border border-[#E0E0E0] px-3.5 py-2.5 text-xs font-semibold hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
              >
                <span className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-[#DC4C3E]" />
                  Gestione utenti (Admin)
                </span>
                {pendingAdminCount > 0 && (
                  <span className="rounded-full bg-[#DC4C3E] px-2 py-0.5 text-[10px] font-bold text-white">
                    {pendingAdminCount} in attesa
                  </span>
                )}
              </button>
            )}

            {/* Cambio password */}
            <div className="rounded-xl border border-[#EEEEEE] dark:border-[#333333]">
              <button
                type="button"
                onClick={() => setShowChangePw((v) => !v)}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold"
              >
                <span className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[#666666] dark:text-[#AAAAAA]" />
                  Cambia password
                </span>
                <span className="text-[#777777]">{showChangePw ? 'Chiudi' : 'Apri'}</span>
              </button>

              {showChangePw && (
                <form
                  onSubmit={handleChangePassword}
                  className="space-y-2.5 border-t border-[#EEEEEE] p-3.5 dark:border-[#333333]"
                >
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={currentPw}
                    onChange={(e) => setCurrentPw(e.target.value)}
                    placeholder="Password attuale"
                    className="w-full rounded-lg border border-[#E0E0E0] bg-white px-3 py-2 text-xs outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  />
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    placeholder="Nuova password (min 8 caratteri)"
                    className="w-full rounded-lg border border-[#E0E0E0] bg-white px-3 py-2 text-xs outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  />
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirmNewPw}
                    onChange={(e) => setConfirmNewPw(e.target.value)}
                    placeholder="Conferma nuova password"
                    className="w-full rounded-lg border border-[#E0E0E0] bg-white px-3 py-2 text-xs outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  />
                  {pwError && (
                    <div className="text-xs text-[#D1453B] dark:text-[#FF7A6E]">{pwError}</div>
                  )}
                  <button
                    type="submit"
                    disabled={pwLoading}
                    className="w-full rounded-lg bg-[#202020] py-2 text-xs font-semibold text-white hover:bg-black disabled:opacity-50 dark:bg-[#EDEDED] dark:text-[#1E1E1E]"
                  >
                    {pwLoading ? 'Salvataggio...' : 'Aggiorna password'}
                  </button>
                </form>
              )}
            </div>

            {offlineLogoutConfirm && (
              <div className="space-y-2 rounded-xl border border-[#D1453B]/40 bg-[#D1453B]/10 p-3 text-xs">
                <div className="font-semibold text-[#D1453B] dark:text-[#FF7A6E]">
                  Modifiche locali non ancora sincronizzate
                </div>
                <p className="text-[#555555] dark:text-[#CCCCCC]">
                  Sei offline o la sincronizzazione non è riuscita. Uscendo adesso, le modifiche in
                  coda su questo dispositivo verranno eliminate.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setOfflineLogoutConfirm(false)}
                    className="flex-1 rounded-lg border border-[#E0E0E0] bg-white py-1.5 font-semibold dark:border-[#3A3A3A] dark:bg-[#252525]"
                  >
                    Annulla
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogoutClick(true)}
                    className="flex-1 rounded-lg bg-[#D1453B] py-1.5 font-semibold text-white"
                  >
                    Esci comunque
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => void handleLogoutAllClick()}
                className="rounded-xl border border-[#E0E0E0] px-3 py-2.5 text-xs font-semibold text-[#555555] hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:text-[#CCCCCC] dark:hover:bg-[#303030]"
              >
                Disconnetti tutti
              </button>
              <button
                type="button"
                onClick={() => void handleLogoutClick(false)}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#D1453B]/10 px-3 py-2.5 text-xs font-semibold text-[#D1453B] hover:bg-[#D1453B]/20 dark:text-[#FF7A6E]"
              >
                <LogOut className="h-3.5 w-3.5" />
                Esci (Logout)
              </button>
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
