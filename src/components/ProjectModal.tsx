import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { TODOIST_COLORS, type Project, type ProjectFolder } from '../types/todo';
import { BottomSheet } from './BottomSheet';

interface ProjectModalProps {
  isOpen: boolean;
  editingProject: Project | null;
  folders: ProjectFolder[];
  defaultFolderId?: string | null;
  onSave: (data: {
    name: string;
    color: string;
    emoji: string | null;
    folderId: string | null;
    isFavorite: boolean;
    viewMode: 'list' | 'board' | 'workflow';
  }) => Promise<void>;
  onClose: () => void;
}

const PROJECT_EMOJIS = ['🚀', '💼', '🏠', '📚', '💡', '🎯', '💻', '🎨', '🏋️', '🛒', '✈️', '🎵'];

export const ProjectModal: React.FC<ProjectModalProps> = ({
  isOpen,
  editingProject,
  folders,
  defaultFolderId = null,
  onSave,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [color, setColor] = useState(TODOIST_COLORS[0].hex);
  const [emoji, setEmoji] = useState('');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [isFavorite, setIsFavorite] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'board' | 'workflow'>('list');

  useEffect(() => {
    if (isOpen) {
      setName(editingProject?.name ?? '');
      setColor(editingProject?.color ?? TODOIST_COLORS[0].hex);
      setEmoji(editingProject?.emoji ?? '');
      setFolderId(editingProject ? (editingProject.folderId ?? null) : defaultFolderId);
      setIsFavorite(editingProject?.isFavorite ?? false);
      setViewMode(editingProject?.viewMode ?? 'list');
    }
  }, [isOpen, editingProject, defaultFolderId]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onSave({
      name: name.trim(),
      color,
      emoji: emoji.trim() || null,
      folderId,
      isFavorite,
      viewMode,
    });
    onClose();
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
          <h2 className="text-base font-bold text-[#202020] dark:text-[#EDEDED]">
            {editingProject ? 'Modifica progetto' : 'Nuovo progetto'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-sm">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#555555] dark:text-[#BBBBBB]">
              Nome
            </label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Es. Lavoro, Casa, Studio..."
              className="w-full rounded-lg border border-[#DDDDDD] bg-transparent px-3 py-2.5 text-base outline-none focus:border-[#DC4C3E] sm:py-2 sm:text-sm dark:border-[#3A3A3A]"
            />
          </div>

          {folders.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#555555] dark:text-[#BBBBBB]">
                Cartella
              </label>
              <select
                value={folderId ?? ''}
                onChange={(e) => setFolderId(e.target.value || null)}
                className="w-full rounded-lg border border-[#DDDDDD] bg-white px-3 py-2 text-base outline-none focus:border-[#DC4C3E] sm:text-sm dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              >
                <option value="">Nessuna cartella</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#555555] dark:text-[#BBBBBB]">
              Emoji (opzionale)
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEmoji('')}
                className={`rounded-lg border px-2 py-1 text-xs ${
                  !emoji
                    ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 font-semibold text-[#DC4C3E]'
                    : 'border-[#E0E0E0] text-[#666666] dark:border-[#3A3A3A] dark:text-[#AAAAAA]'
                }`}
              >
                Nessuna
              </button>
              {PROJECT_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setEmoji(em)}
                  className={`flex h-8 w-8 items-center justify-center rounded-lg border text-base ${
                    emoji === em
                      ? 'border-[#DC4C3E] bg-[#DC4C3E]/10'
                      : 'border-[#E5E5E5] hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:hover:bg-[#333333]'
                  }`}
                >
                  {em}
                </button>
              ))}
              <input
                type="text"
                maxLength={8}
                value={emoji}
                onChange={(e) => setEmoji(e.target.value)}
                placeholder="Altra..."
                className="w-20 rounded-lg border border-[#DDDDDD] bg-transparent px-2 py-1 text-center text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#555555] dark:text-[#BBBBBB]">
              Colore
            </label>
            <div className="flex flex-wrap gap-2.5 sm:gap-2">
              {TODOIST_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.name}
                  onClick={() => setColor(c.hex)}
                  className={`h-8 w-8 rounded-full transition-transform sm:h-7 sm:w-7 ${
                    color === c.hex ? 'scale-110 ring-2 ring-offset-2 ring-[#202020] dark:ring-white dark:ring-offset-[#252525]' : ''
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#555555] dark:text-[#BBBBBB]">
              Vista predefinita
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`rounded-lg border px-3 py-2.5 text-xs font-medium sm:py-2 ${
                  viewMode === 'list'
                    ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                    : 'border-[#E0E0E0] dark:border-[#3A3A3A]'
                }`}
              >
                Lista
              </button>
              <button
                type="button"
                onClick={() => setViewMode('workflow')}
                className={`rounded-lg border px-3 py-2.5 text-xs font-medium sm:py-2 ${
                  viewMode === 'workflow'
                    ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                    : 'border-[#E0E0E0] dark:border-[#3A3A3A]'
                }`}
              >
                Workflow
              </button>
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={`rounded-lg border px-3 py-2.5 text-xs font-medium sm:py-2 ${
                  viewMode === 'board'
                    ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                    : 'border-[#E0E0E0] dark:border-[#3A3A3A]'
                }`}
              >
                Bacheca
              </button>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#EEEEEE] px-3 py-3 sm:py-2.5 dark:border-[#333333]">
            <span className="text-xs font-medium">Aggiungi ai preferiti</span>
            <input
              type="checkbox"
              checked={isFavorite}
              onChange={(e) => setIsFavorite(e.target.checked)}
              className="h-4 w-4 accent-[#DC4C3E]"
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-[#F3F3F3] px-4 py-2.5 text-sm font-semibold text-[#444444] hover:bg-[#E7E7E7] sm:px-3.5 sm:py-2 sm:text-xs dark:bg-[#333333] dark:text-[#CCCCCC]"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className="rounded-lg bg-[#DC4C3E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#C53727] disabled:opacity-50 sm:py-2 sm:text-xs"
            >
              {editingProject ? 'Salva modifiche' : 'Crea progetto'}
            </button>
          </div>
        </form>
      </div>
    </BottomSheet>
  );
};
