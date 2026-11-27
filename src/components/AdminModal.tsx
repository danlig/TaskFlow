import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CloudOff,
  KeyRound,
  RefreshCw,
  Shield,
  ShieldOff,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuthSync } from '../context/AuthSyncContext';
import { useToast } from '../context/ToastContext';
import type { AdminUser } from '../types/todo';
import { BottomSheet } from './BottomSheet';

interface AdminModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatDateTime(ts: number | null): string {
  if (!ts) return 'Mai';
  try {
    return new Date(ts).toLocaleString('it-IT', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '-';
  }
}

export const AdminModal: React.FC<AdminModalProps> = ({ isOpen, onClose }) => {
  const { user: currentUser, isOnline, refreshAdminCount } = useAuthSync();
  const { showToast } = useToast();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [tempPassword, setTempPassword] = useState('');

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.adminGetUsers();
      setUsers(res.users);
      await refreshAdminCount();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nel caricamento utenti',
      });
    } finally {
      setLoading(false);
    }
  }, [refreshAdminCount, showToast]);

  useEffect(() => {
    if (isOpen) {
      setResetTargetId(null);
      setTempPassword('');
      void loadUsers();
    }
  }, [isOpen, loadUsers]);

  if (!isOpen) return null;

  const pendingUsers = users.filter((u) => u.status === 'pending');
  const managedUsers = users.filter((u) => u.status !== 'pending');

  const runUserAction = async (userId: string, fn: () => Promise<void>, successMessage: string) => {
    setBusyId(userId);
    try {
      await fn();
      showToast({ message: successMessage });
      await loadUsers();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Operazione non riuscita',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="md:max-w-2xl"
      panelClassName="p-5 pt-0 md:pt-5"
    >
      <div className="flex max-h-[82dvh] flex-col overflow-hidden pt-1 md:pt-0">
        <div className="mb-4 flex shrink-0 items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-[#DC4C3E]" />
            <h2 className="text-base font-bold">Gestione utenti</h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadUsers()}
              title="Aggiorna elenco"
              className="rounded-lg p-2 text-[#666666] hover:bg-[#F2F2F2] md:p-1.5 dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto pr-0.5 text-sm">
          {!isOnline && (
            <div className="flex items-center gap-2 rounded-xl border border-[#EB8909]/40 bg-[#EB8909]/10 px-3 py-2.5 text-xs text-[#9C5700] dark:text-[#FFC069]">
              <CloudOff className="h-4 w-4 shrink-0" />
              <span>Sei offline: la gestione utenti richiede una connessione internet.</span>
            </div>
          )}
          {/* Richieste in attesa */}
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-[#666666] uppercase dark:text-[#AAAAAA]">
              <span>Richieste in attesa</span>
              {pendingUsers.length > 0 && (
                <span className="rounded-full bg-[#DC4C3E] px-2 py-0.5 text-[10px] font-bold text-white">
                  {pendingUsers.length}
                </span>
              )}
            </div>

            {pendingUsers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E0E0E0] p-4 text-center text-xs text-[#777777] dark:border-[#3A3A3A] dark:text-[#999999]">
                Nessuna richiesta di registrazione in attesa.
              </div>
            ) : (
              <div className="space-y-2">
                {pendingUsers.map((u) => (
                  <div
                    key={u.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EB8909]/35 bg-[#EB8909]/5 p-3"
                  >
                    <div>
                      <div className="font-semibold">@{u.username}</div>
                      <div className="text-[11px] text-[#777777] dark:text-[#999999]">
                        Registrato il {formatDateTime(u.createdAt)} · IP:{' '}
                        <span className="font-mono text-[#444444] dark:text-[#CCCCCC]">
                          {u.registrationIp ?? 'N/D'}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() =>
                          void runUserAction(
                            u.id,
                            () => api.adminApproveUser(u.id).then(() => undefined),
                            `@${u.username} approvato`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-[#058527] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#046B1E] disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Approva
                      </button>
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() => {
                          if (!window.confirm(`Rifiutare ed eliminare la richiesta di @${u.username}?`)) {
                            return;
                          }
                          void runUserAction(
                            u.id,
                            () => api.adminRejectUser(u.id).then(() => undefined),
                            `Richiesta di @${u.username} rifiutata`
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#D1453B]/40 px-3 py-1.5 text-xs font-semibold text-[#D1453B] hover:bg-[#D1453B]/10 disabled:opacity-50 dark:text-[#FF7A6E]"
                      >
                        <X className="h-3.5 w-3.5" />
                        Rifiuta
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Utenti esistenti */}
          <div>
            <div className="mb-2 text-xs font-semibold tracking-wide text-[#666666] uppercase dark:text-[#AAAAAA]">
              Utenti registrati ({managedUsers.length})
            </div>

            <div className="space-y-2.5">
              {managedUsers.map((u) => {
                const isSelf = u.id === currentUser?.id;
                const isBusy = busyId === u.id;
                const isSuspended = u.status === 'suspended';

                return (
                  <div
                    key={u.id}
                    className="rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">@{u.username}</span>
                          {isSelf && (
                            <span className="rounded bg-[#EFECE7] px-1.5 py-0.5 text-[10px] font-medium text-[#666666] dark:bg-[#333333] dark:text-[#BBBBBB]">
                              tu
                            </span>
                          )}
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              u.role === 'admin'
                                ? 'bg-[#DC4C3E]/15 text-[#DC4C3E] dark:text-[#FF7A6E]'
                                : 'bg-[#246FE0]/15 text-[#246FE0] dark:text-[#6EA8FF]'
                            }`}
                          >
                            {u.role === 'admin' ? 'Admin' : 'Utente'}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              isSuspended
                                ? 'bg-[#D1453B]/15 text-[#D1453B] dark:text-[#FF7A6E]'
                                : 'bg-[#058527]/15 text-[#058527] dark:text-[#4BB543]'
                            }`}
                          >
                            {isSuspended ? 'Sospeso' : 'Attivo'}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-[#777777] dark:text-[#999999]">
                          Ultimo accesso: {formatDateTime(u.lastLoginAt)}
                          {' · '}IP reg.:{' '}
                          <span className="font-mono text-[#555555] dark:text-[#BBBBBB]">
                            {u.registrationIp ?? 'N/D'}
                          </span>
                          {' · '}IP ultimo accesso:{' '}
                          <span className="font-mono text-[#555555] dark:text-[#BBBBBB]">
                            {u.lastLoginIp ?? 'N/D'}
                          </span>
                          {u.mustChangePassword ? ' · Password temporanea attiva' : ''}
                        </div>
                      </div>

                      {!isSelf && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void runUserAction(
                                u.id,
                                () =>
                                  api
                                    .adminUpdateUser(u.id, {
                                      status: isSuspended ? 'active' : 'suspended',
                                    })
                                    .then(() => undefined),
                                isSuspended
                                  ? `@${u.username} riattivato`
                                  : `@${u.username} sospeso`
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E0E0E0] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[#F5F5F5] disabled:opacity-50 dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
                          >
                            {isSuspended ? (
                              <>
                                <UserCheck className="h-3.5 w-3.5 text-[#058527]" />
                                Riattiva
                              </>
                            ) : (
                              <>
                                <UserX className="h-3.5 w-3.5 text-[#EB8909]" />
                                Sospendi
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void runUserAction(
                                u.id,
                                () =>
                                  api
                                    .adminUpdateUser(u.id, {
                                      role: u.role === 'admin' ? 'user' : 'admin',
                                    })
                                    .then(() => undefined),
                                u.role === 'admin'
                                  ? `@${u.username} impostato come Utente`
                                  : `@${u.username} promosso ad Admin`
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E0E0E0] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[#F5F5F5] disabled:opacity-50 dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
                          >
                            {u.role === 'admin' ? (
                              <>
                                <ShieldOff className="h-3.5 w-3.5" />
                                Rimuovi Admin
                              </>
                            ) : (
                              <>
                                <Shield className="h-3.5 w-3.5 text-[#DC4C3E]" />
                                Promuovi Admin
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setResetTargetId(resetTargetId === u.id ? null : u.id);
                              setTempPassword('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E0E0E0] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[#F5F5F5] disabled:opacity-50 dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            Reset password
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              if (
                                !window.confirm(
                                  `Eliminare definitivamente @${u.username} e tutti i suoi dati cloud?`
                                )
                              ) {
                                return;
                              }
                              void runUserAction(
                                u.id,
                                () => api.adminDeleteUser(u.id).then(() => undefined),
                                `@${u.username} eliminato`
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#D1453B]/40 px-2.5 py-1.5 text-[11px] font-semibold text-[#D1453B] hover:bg-[#D1453B]/10 disabled:opacity-50 dark:text-[#FF7A6E]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Elimina
                          </button>
                        </div>
                      )}
                    </div>

                    {resetTargetId === u.id && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (tempPassword.length < 8) {
                            showToast({ message: 'La password temporanea richiede almeno 8 caratteri' });
                            return;
                          }
                          void runUserAction(
                            u.id,
                            async () => {
                              await api.adminResetPassword(u.id, tempPassword);
                              setResetTargetId(null);
                              setTempPassword('');
                            },
                            `Password temporanea impostata per @${u.username}`
                          );
                        }}
                        className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#EEEEEE] pt-3 dark:border-[#333333]"
                      >
                        <input
                          type="password"
                          value={tempPassword}
                          onChange={(e) => setTempPassword(e.target.value)}
                          placeholder="Nuova password temporanea (min 8 caratteri)"
                          className="min-w-[200px] flex-1 rounded-lg border border-[#E0E0E0] bg-white px-3 py-1.5 text-xs outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                        />
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="rounded-lg bg-[#DC4C3E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C53727] disabled:opacity-50"
                        >
                          Salva
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetTargetId(null);
                            setTempPassword('');
                          }}
                          className="rounded-lg border border-[#E0E0E0] px-3 py-1.5 text-xs font-semibold dark:border-[#3A3A3A]"
                        >
                          Annulla
                        </button>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </BottomSheet>
  );
};
