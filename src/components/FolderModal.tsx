import React, { useEffect, useState } from 'react';
import { Folder, X } from 'lucide-react';
import { TODOIST_COLORS, type ProjectFolder } from '../types/todo';
import { BottomSheet } from './BottomSheet';

interface FolderModalProps {
  isOpen: boolean;
  editingFolder: ProjectFolder | null;
  onSave: (data: { name: string; color: string }) => Promise<void>;
  onClose: () => void;
}

export const FolderModal: React.FC<FolderModalProps> = ({
  isOpen,
  editingFolder,
  onSave,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [color, setColor] = useState(TODOIST_COLORS[7].hex);

  useEffect(() => {
    if (isOpen) {
      setName(editingFolder?.name ?? '');
      setColor(editingFolder?.color ?? TODOIST_COLORS[7].hex);
    }
  }, [isOpen, editingFolder]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onSave({ name: name.trim(), color });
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
          <div className="flex items-center gap-2">
            <Folder className="h-4 w-4" style={{ color }} />
            <h2 className="text-base font-bold text-[#202020] dark:text-[#EDEDED]">
              {editingFolder ? 'Modifica cartella' : 'Nuova cartella'}
            </h2>
          </div>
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
              Nome cartella
            </label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Es. Clienti, Università, Personale..."
              className="w-full rounded-lg border border-[#DDDDDD] bg-transparent px-3 py-2.5 text-base outline-none focus:border-[#DC4C3E] sm:py-2 sm:text-sm dark:border-[#3A3A3A]"
            />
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
                    color === c.hex
                      ? 'scale-110 ring-2 ring-[#202020] ring-offset-2 dark:ring-white dark:ring-offset-[#252525]'
                      : ''
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
          </div>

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
              {editingFolder ? 'Salva modifiche' : 'Crea cartella'}
            </button>
          </div>
        </form>
      </div>
    </BottomSheet>
  );
};
