import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { TODOIST_COLORS, type Project } from '../types/todo';

interface ProjectModalProps {
  isOpen: boolean;
  editingProject: Project | null;
  onSave: (data: { name: string; color: string; isFavorite: boolean; viewMode: 'list' | 'board' }) => Promise<void>;
  onClose: () => void;
}

export const ProjectModal: React.FC<ProjectModalProps> = ({
  isOpen,
  editingProject,
  onSave,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [color, setColor] = useState(TODOIST_COLORS[0].hex);
  const [isFavorite, setIsFavorite] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');

  useEffect(() => {
    if (isOpen) {
      setName(editingProject?.name ?? '');
      setColor(editingProject?.color ?? TODOIST_COLORS[0].hex);
      setIsFavorite(editingProject?.isFavorite ?? false);
      setViewMode(editingProject?.viewMode ?? 'list');
    }
  }, [isOpen, editingProject]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onSave({ name: name.trim(), color, isFavorite, viewMode });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl dark:bg-[#252525]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold text-[#202020] dark:text-[#EDEDED]">
            {editingProject ? 'Modifica progetto' : 'Nuovo progetto'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#777777] hover:bg-[#F2F2F2] dark:hover:bg-[#333333]"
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
              className="w-full rounded-lg border border-[#DDDDDD] bg-transparent px-3 py-2 text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#555555] dark:text-[#BBBBBB]">
              Colore
            </label>
            <div className="flex flex-wrap gap-2">
              {TODOIST_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.name}
                  onClick={() => setColor(c.hex)}
                  className={`h-7 w-7 rounded-full transition-transform ${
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
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  viewMode === 'list'
                    ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                    : 'border-[#E0E0E0] dark:border-[#3A3A3A]'
                }`}
              >
                Lista
              </button>
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  viewMode === 'board'
                    ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                    : 'border-[#E0E0E0] dark:border-[#3A3A3A]'
                }`}
              >
                Bacheca (Kanban)
              </button>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#EEEEEE] px-3 py-2.5 dark:border-[#333333]">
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
              className="rounded-lg bg-[#F3F3F3] px-3.5 py-2 text-xs font-semibold text-[#444444] hover:bg-[#E7E7E7] dark:bg-[#333333] dark:text-[#CCCCCC]"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className="rounded-lg bg-[#DC4C3E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C53727] disabled:opacity-50"
            >
              {editingProject ? 'Salva modifiche' : 'Crea progetto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
