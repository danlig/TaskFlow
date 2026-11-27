import React, { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, Ticket, X } from 'lucide-react';
import { api } from '../api/client';
import { useAuthSync } from '../context/AuthSyncContext';
import { useToast } from '../context/ToastContext';
import { BottomSheet } from './BottomSheet';

interface JoinProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onJoined: (projectId: string) => void;
}

function extractInviteCode(raw: string): string {
  const trimmed = raw.trim();
  try {
    if (trimmed.includes('://') || trimmed.includes('invite=')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://dummy.local/${trimmed}`);
      const param = url.searchParams.get('invite');
      if (param) return param.trim().toUpperCase();
    }
  } catch {
    // Fallback to raw trimmed text
  }
  return trimmed.toUpperCase();
}

export const JoinProjectModal: React.FC<JoinProjectModalProps> = ({
  isOpen,
  onClose,
  onJoined,
}) => {
  const { isOnline, syncNow } = useAuthSync();
  const { showToast } = useToast();
  const [input, setInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setInput('');
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = extractInviteCode(input);
    if (!code) {
      setError('Inserisci un codice o un link di invito.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await api.joinProjectInvite(code);
      await syncNow();
      if (res.alreadyOwner) {
        showToast({ message: `Sei già il proprietario di “${res.projectName}”` });
      } else {
        showToast({
          message: `Ti sei unito a “${res.projectName}” (${res.role === 'editor' ? 'Editor' : 'Visualizzatore'})`,
        });
      }
      onJoined(res.projectId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Codice invito non valido');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="md:max-w-md"
      panelClassName="p-5 pt-0 md:pt-5"
    >
      <div className="pt-1 md:pt-0">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Ticket className="h-5 w-5 text-[#246FE0]" />
            <h2 className="text-base font-bold">Unisciti a un progetto</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-sm">
          {!isOnline && (
            <div className="flex items-center gap-2 rounded-xl border border-[#EB8909]/40 bg-[#EB8909]/10 px-3 py-2.5 text-xs text-[#9C5700] dark:text-[#FFC069]">
              <CloudOff className="h-4 w-4 shrink-0" />
              <span>Sei offline: unirti a un progetto condiviso richiede una connessione internet.</span>
            </div>
          )}
          <p className="text-xs text-[#666666] dark:text-[#AAAAAA]">
            Incolla il codice invito oppure l’intero link condiviso dal proprietario del progetto.
          </p>
          <input
            type="text"
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="es. ABCD1234EF oppure https://.../?invite=..."
            className="w-full rounded-xl border border-[#E0E0E0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
          />
          {error && (
            <div className="rounded-xl border border-[#D1453B]/30 bg-[#D1453B]/10 px-3 py-2 text-xs text-[#D1453B] dark:text-[#FF7A6E]">
              {error}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#E0E0E0] px-4 py-2 text-xs font-semibold hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={submitting || !input.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#DC4C3E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C53727] disabled:opacity-50"
            >
              {submitting && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
              Unisciti
            </button>
          </div>
        </form>
      </div>
    </BottomSheet>
  );
};
