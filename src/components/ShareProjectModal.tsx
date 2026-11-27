import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CloudOff,
  Copy,
  Eye,
  Globe,
  Link2,
  RefreshCw,
  Ticket,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuthSync } from '../context/AuthSyncContext';
import { useToast } from '../context/ToastContext';
import type {
  Project,
  ProjectCollaborator,
  ProjectInvite,
  ProjectPublicLink,
  ShareRole,
} from '../types/todo';
import { BottomSheet } from './BottomSheet';

interface ShareProjectModalProps {
  project: Project | null;
  onClose: () => void;
  onSharesChanged: () => void;
}

export const ShareProjectModal: React.FC<ShareProjectModalProps> = ({
  project,
  onClose,
  onSharesChanged,
}) => {
  const { showToast } = useToast();
  const { isOnline } = useAuthSync();
  const [loading, setLoading] = useState(false);
  const [collaborators, setCollaborators] = useState<ProjectCollaborator[]>([]);
  const [invites, setInvites] = useState<ProjectInvite[]>([]);
  const [publicLink, setPublicLink] = useState<ProjectPublicLink | null>(null);

  const [usernameInput, setUsernameInput] = useState('');
  const [newRole, setNewRole] = useState<ShareRole>('editor');
  const [inviteRole, setInviteRole] = useState<ShareRole>('editor');
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadShares = useCallback(async () => {
    if (!project) return;
    setLoading(true);
    try {
      const res = await api.getProjectShares(project.id);
      setCollaborators(res.collaborators);
      setInvites(res.invites);
      setPublicLink(res.publicLink);
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nel caricamento condivisioni',
      });
    } finally {
      setLoading(false);
    }
  }, [project, showToast]);

  useEffect(() => {
    if (project) {
      setUsernameInput('');
      void loadShares();
    }
  }, [project, loadShares]);

  if (!project) return null;

  const copyText = async (text: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
      showToast({ message: `${label} copiato negli appunti` });
    } catch {
      showToast({ message: 'Impossibile copiare negli appunti' });
    }
  };

  const handleAddCollaborator = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = usernameInput.trim().replace(/^@+/, '');
    if (!clean) return;
    setBusy(true);
    try {
      await api.shareProjectWithUser(project.id, clean, newRole);
      setUsernameInput('');
      await loadShares();
      onSharesChanged();
      showToast({ message: `Progetto condiviso con @${clean}` });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Impossibile condividere il progetto',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (userId: string, role: ShareRole) => {
    setBusy(true);
    try {
      await api.updateProjectShareRole(project.id, userId, role);
      await loadShares();
      onSharesChanged();
      showToast({ message: 'Permessi aggiornati' });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nell’aggiornamento ruolo',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveCollaborator = async (collab: ProjectCollaborator) => {
    setBusy(true);
    try {
      await api.removeProjectCollaborator(project.id, collab.userId);
      await loadShares();
      onSharesChanged();
      showToast({ message: `Accesso rimosso per @${collab.username}` });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nella rimozione',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvite = async () => {
    setBusy(true);
    try {
      await api.createProjectInvite(project.id, inviteRole);
      await loadShares();
      showToast({ message: 'Codice invito generato' });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nella creazione invito',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setBusy(true);
    try {
      await api.revokeProjectInvite(project.id, inviteId);
      await loadShares();
      showToast({ message: 'Invito revocato' });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nella revoca invito',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePublicLink = async (enabled: boolean, regenerate = false) => {
    setBusy(true);
    try {
      const res = await api.setProjectPublicLink(project.id, enabled, regenerate);
      setPublicLink(res.publicLink);
      showToast({
        message: regenerate
          ? 'Nuovo link pubblico generato'
          : enabled
            ? 'Link pubblico attivato'
            : 'Link pubblico disattivato',
      });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nel link pubblico',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePublicLink = async () => {
    setBusy(true);
    try {
      await api.deleteProjectPublicLink(project.id);
      setPublicLink(null);
      showToast({ message: 'Link pubblico rimosso definitivamente' });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nella rimozione del link',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMakePrivate = async () => {
    if (
      !window.confirm(
        `Rendere "${project.name}" completamente privato? Tutti i collaboratori, gli inviti e il link pubblico verranno rimossi.`
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await api.makeProjectPrivate(project.id);
      setCollaborators([]);
      setInvites([]);
      setPublicLink(null);
      onSharesChanged();
      showToast({ message: `"${project.name}" ora è privato` });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nel rendere privato il progetto',
      });
    } finally {
      setBusy(false);
    }
  };

  const hasAnySharing =
    collaborators.length > 0 || invites.length > 0 || Boolean(publicLink);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const publicUrl = publicLink ? `${origin}/?share=${encodeURIComponent(publicLink.token)}` : '';

  return (
    <BottomSheet
      isOpen={Boolean(project)}
      onClose={onClose}
      maxWidthClass="md:max-w-xl"
      panelClassName="p-5 pt-0 md:pt-5"
    >
      <div className="flex max-h-[82dvh] flex-col overflow-hidden pt-1 md:pt-0">
        <div className="mb-4 flex shrink-0 items-center justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <Users className="h-5 w-5 shrink-0 text-[#DC4C3E]" />
            <h2 className="truncate text-base font-bold">Condividi “{project.name}”</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto pr-0.5 text-sm">
          {!isOnline && (
            <div className="flex items-center gap-2 rounded-xl border border-[#EB8909]/40 bg-[#EB8909]/10 px-3 py-2.5 text-xs text-[#9C5700] dark:text-[#FFC069]">
              <CloudOff className="h-4 w-4 shrink-0" />
              <span>Sei offline: la gestione delle condivisioni richiede una connessione internet.</span>
            </div>
          )}
          {/* 1. Condivisione diretta per @username */}
          <div className="space-y-3 rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]">
            <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[#555555] uppercase dark:text-[#AAAAAA]">
              <UserPlus className="h-3.5 w-3.5 text-[#DC4C3E]" />
              Aggiungi collaboratore (@username)
            </div>

            <form onSubmit={handleAddCollaborator} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder="@username"
                className="min-w-[140px] flex-1 rounded-xl border border-[#E0E0E0] bg-white px-3 py-2 text-xs outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as ShareRole)}
                className="rounded-xl border border-[#E0E0E0] bg-white px-2.5 py-2 text-xs outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Visualizzatore</option>
              </select>
              <button
                type="submit"
                disabled={busy || !usernameInput.trim()}
                className="rounded-xl bg-[#DC4C3E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#C53727] disabled:opacity-50"
              >
                Condividi
              </button>
            </form>

            {loading ? (
              <div className="py-2 text-xs text-[#777777]">Caricamento collaboratori...</div>
            ) : collaborators.length > 0 ? (
              <div className="space-y-2 pt-1">
                {collaborators.map((c) => (
                  <div
                    key={c.userId}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#F8F7F4] px-3 py-2 dark:bg-[#2C2C2C]"
                  >
                    <span className="truncate text-xs font-semibold">@{c.username}</span>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={c.role}
                        disabled={busy}
                        onChange={(e) => void handleRoleChange(c.userId, e.target.value as ShareRole)}
                        className="rounded-lg border border-[#E0E0E0] bg-white px-2 py-1 text-[11px] outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                      >
                        <option value="editor">Editor</option>
                        <option value="viewer">Visualizzatore</option>
                      </select>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRemoveCollaborator(c)}
                        title="Rimuovi accesso"
                        className="rounded-lg p-1.5 text-[#777777] hover:bg-red-50 hover:text-[#D1453B] dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-[#777777] dark:text-[#999999]">
                Nessun collaboratore aggiunto direttamente.
              </div>
            )}
          </div>

          {/* 2. Codici e link di invito */}
          <div className="space-y-3 rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[#555555] uppercase dark:text-[#AAAAAA]">
                <Ticket className="h-3.5 w-3.5 text-[#246FE0]" />
                Codici e link di invito
              </div>
            </div>
            <p className="text-[11px] text-[#777777] dark:text-[#999999]">
              Chi ha un account può unirsi a questo progetto usando il codice o il link invito.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as ShareRole)}
                className="rounded-xl border border-[#E0E0E0] bg-white px-2.5 py-2 text-xs outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              >
                <option value="editor">Ruolo Editor</option>
                <option value="viewer">Ruolo Visualizzatore</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCreateInvite()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E0E0E0] px-3 py-2 text-xs font-semibold hover:bg-[#F5F5F5] disabled:opacity-50 dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
              >
                <Link2 className="h-3.5 w-3.5 text-[#246FE0]" />
                Genera codice / link
              </button>
            </div>

            {invites.length > 0 && (
              <div className="space-y-2">
                {invites.map((inv) => {
                  const inviteUrl = `${origin}/?invite=${encodeURIComponent(inv.code)}`;
                  return (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F8F7F4] px-3 py-2 dark:bg-[#2C2C2C]"
                    >
                      <div className="flex items-center gap-2">
                        <code className="rounded bg-white px-2 py-0.5 text-xs font-bold tracking-wider dark:bg-[#1E1E1E]">
                          {inv.code}
                        </code>
                        <span className="rounded-full bg-[#246FE0]/15 px-2 py-0.5 text-[10px] font-semibold text-[#246FE0] dark:text-[#6EA8FF]">
                          {inv.role === 'editor' ? 'Editor' : 'Visualizzatore'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void copyText(inv.code, `code-${inv.id}`, 'Codice invito')}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E0E0E0] bg-white px-2 py-1 text-[11px] font-medium hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                        >
                          {copiedKey === `code-${inv.id}` ? (
                            <Check className="h-3 w-3 text-[#058527]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          Codice
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyText(inviteUrl, `link-${inv.id}`, 'Link invito')}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E0E0E0] bg-white px-2 py-1 text-[11px] font-medium hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                        >
                          {copiedKey === `link-${inv.id}` ? (
                            <Check className="h-3 w-3 text-[#058527]" />
                          ) : (
                            <Link2 className="h-3 w-3" />
                          )}
                          Link
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRevokeInvite(inv.id)}
                          title="Revoca invito"
                          className="rounded-lg p-1.5 text-[#777777] hover:bg-red-50 hover:text-[#D1453B] dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. Link pubblico in sola lettura (senza login) */}
          <div className="space-y-3 rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[#555555] uppercase dark:text-[#AAAAAA]">
                <Globe className="h-3.5 w-3.5 text-[#058527]" />
                Link pubblico (sola lettura)
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTogglePublicLink(!publicLink?.enabled, false)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                  publicLink?.enabled
                    ? 'bg-[#058527]/15 text-[#058527] dark:text-[#4BB543]'
                    : 'bg-[#F2F2F2] text-[#555555] hover:bg-[#E7E7E7] dark:bg-[#333333] dark:text-[#CCCCCC]'
                }`}
              >
                {publicLink?.enabled ? 'Attivo' : 'Attiva'}
              </button>
            </div>

            <div className="flex items-start gap-2 text-[11px] text-[#777777] dark:text-[#999999]">
              <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Chiunque abbia questo link può leggere le attività di questo progetto anche senza
                accedere a un account.
              </span>
            </div>

            {publicLink?.enabled && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={publicUrl}
                    onClick={(e) => e.currentTarget.select()}
                    className="flex-1 rounded-lg border border-[#E0E0E0] bg-[#F8F7F4] px-2.5 py-1.5 text-xs outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  />
                  <button
                    type="button"
                    onClick={() => void copyText(publicUrl, 'public-url', 'Link pubblico')}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#202020] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-black dark:bg-[#EDEDED] dark:text-[#1E1E1E]"
                  >
                    {copiedKey === 'public-url' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copia
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTogglePublicLink(true, true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#666666] hover:text-[#DC4C3E] dark:text-[#AAAAAA]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Rigenera link (invalida il precedente)
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeletePublicLink()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#D1453B] hover:underline dark:text-[#FF7A6E]"
                  >
                    <Trash2 className="h-3 w-3" />
                    Rimuovi link
                  </button>
                </div>
              </div>
            )}

            {publicLink && !publicLink.enabled && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDeletePublicLink()}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#D1453B] hover:underline dark:text-[#FF7A6E]"
                >
                  <Trash2 className="h-3 w-3" />
                  Rimuovi link salvato
                </button>
              </div>
            )}
          </div>

          {hasAnySharing && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D1453B]/30 bg-[#D1453B]/5 p-3.5">
              <div>
                <div className="text-xs font-semibold text-[#D1453B] dark:text-[#FF7A6E]">
                  Rendi progetto privato
                </div>
                <div className="text-[11px] text-[#666666] dark:text-[#AAAAAA]">
                  Rimuove subito tutti i collaboratori, i codici invito e il link pubblico.
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleMakePrivate()}
                className="rounded-xl bg-[#D1453B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#B8372E] disabled:opacity-50"
              >
                Rendi privato
              </button>
            </div>
          )}
        </div>
      </div>
    </BottomSheet>
  );
};
