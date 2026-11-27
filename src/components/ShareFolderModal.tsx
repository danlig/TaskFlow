import React, { useCallback, useEffect, useState } from 'react';
import { CloudOff, Folder, Trash2, UserPlus, Users, X } from 'lucide-react';
import { api } from '../api/client';
import { useAuthSync } from '../context/AuthSyncContext';
import { useToast } from '../context/ToastContext';
import type {
  Project,
  ProjectCollaborator,
  ProjectFolder,
  ShareRole,
} from '../types/todo';
import { BottomSheet } from './BottomSheet';

interface ShareFolderModalProps {
  folder: ProjectFolder | null;
  folderProjects: Project[];
  onClose: () => void;
  onSharesChanged: () => void;
}

export const ShareFolderModal: React.FC<ShareFolderModalProps> = ({
  folder,
  folderProjects,
  onClose,
  onSharesChanged,
}) => {
  const { showToast } = useToast();
  const { isOnline } = useAuthSync();
  const [loading, setLoading] = useState(false);
  const [collaborators, setCollaborators] = useState<ProjectCollaborator[]>([]);
  const [usernameInput, setUsernameInput] = useState('');
  const [newRole, setNewRole] = useState<ShareRole>('editor');
  const [busy, setBusy] = useState(false);

  const loadShares = useCallback(async () => {
    if (!folder) return;
    setLoading(true);
    try {
      const res = await api.getFolderShares(folder.id);
      setCollaborators(res.collaborators);
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nel caricamento condivisioni cartella',
      });
    } finally {
      setLoading(false);
    }
  }, [folder, showToast]);

  useEffect(() => {
    if (folder) {
      setUsernameInput('');
      void loadShares();
    }
  }, [folder, loadShares]);

  if (!folder) return null;

  const handleAddCollaborator = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = usernameInput.trim().replace(/^@+/, '');
    if (!clean) return;
    setBusy(true);
    try {
      await api.shareFolderWithUser(folder.id, clean, newRole);
      setUsernameInput('');
      await loadShares();
      onSharesChanged();
      showToast({ message: `Cartella condivisa con @${clean}` });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Impossibile condividere la cartella',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (userId: string, role: ShareRole) => {
    setBusy(true);
    try {
      await api.updateFolderShareRole(folder.id, userId, role);
      await loadShares();
      onSharesChanged();
      showToast({ message: 'Permessi cartella aggiornati' });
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
      await api.removeFolderCollaborator(folder.id, collab.userId);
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

  const handleMakePrivate = async () => {
    if (
      !window.confirm(
        `Rendere "${folder.name}" privata? Tutti i collaboratori perderanno l'accesso condiviso tramite questa cartella.`
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await api.makeFolderPrivate(folder.id);
      setCollaborators([]);
      onSharesChanged();
      showToast({ message: `"${folder.name}" ora è privata` });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nel rendere privata la cartella',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      isOpen={Boolean(folder)}
      onClose={onClose}
      maxWidthClass="md:max-w-lg"
      panelClassName="p-5 pt-0 md:pt-5"
    >
      <div className="flex max-h-[82dvh] flex-col overflow-hidden pt-1 md:pt-0">
        <div className="mb-4 flex shrink-0 items-center justify-between">
          <div className="flex min-w-0 items-center gap-2">
            {folder.emoji ? (
              <span className="text-lg">{folder.emoji}</span>
            ) : (
              <Folder className="h-5 w-5 shrink-0" style={{ color: folder.color }} />
            )}
            <h2 className="truncate text-base font-bold">Condividi cartella “{folder.name}”</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto pr-0.5 text-sm">
          {!isOnline && (
            <div className="flex items-center gap-2 rounded-xl border border-[#EB8909]/40 bg-[#EB8909]/10 px-3 py-2.5 text-xs text-[#9C5700] dark:text-[#FFC069]">
              <CloudOff className="h-4 w-4 shrink-0" />
              <span>Sei offline: la gestione delle condivisioni richiede una connessione internet.</span>
            </div>
          )}
          <div className="rounded-xl border border-[#EEEEEE] bg-[#FCFAF8] p-3 text-xs text-[#666666] dark:border-[#333333] dark:bg-[#262626] dark:text-[#AAAAAA]">
            <div className="flex items-center gap-1.5 font-semibold text-[#202020] dark:text-[#EDEDED]">
              <Users className="h-3.5 w-3.5 text-[#DC4C3E]" />
              Condivisione automatica dei progetti nella cartella
            </div>
            <p className="mt-1">
              Ogni progetto presente o spostato dentro questa cartella sarà automaticamente condiviso
              con i collaboratori indicati qui ({folderProjects.length} progetti attuali).
            </p>
            {folderProjects.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {folderProjects.map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[#444444] shadow-2xs dark:bg-[#1E1E1E] dark:text-[#CCCCCC]"
                  >
                    {p.emoji ? <span>{p.emoji}</span> : <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />}
                    {p.name}
                  </span>
                ))}
              </div>
            )}
          </div>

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
                Nessun collaboratore su questa cartella.
              </div>
            )}
          </div>

          {collaborators.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D1453B]/30 bg-[#D1453B]/5 p-3.5">
              <div>
                <div className="text-xs font-semibold text-[#D1453B] dark:text-[#FF7A6E]">
                  Rendi cartella privata
                </div>
                <div className="text-[11px] text-[#666666] dark:text-[#AAAAAA]">
                  Rimuove subito tutti i collaboratori da questa cartella.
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
