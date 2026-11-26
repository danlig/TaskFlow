import React, { useEffect, useState } from 'react';
import { BookOpen, X } from 'lucide-react';
import type { Habit } from '../types/todo';
import { BottomSheet } from './BottomSheet';

interface HabitNoteModalProps {
  isOpen: boolean;
  habit: Habit | null;
  date: string;
  initialNote: string;
  onSave: (note: string) => Promise<void>;
  onClose: () => void;
}

export const HabitNoteModal: React.FC<HabitNoteModalProps> = ({
  isOpen,
  habit,
  date,
  initialNote,
  onSave,
  onClose,
}) => {
  const [note, setNote] = useState(initialNote);

  useEffect(() => {
    if (isOpen) {
      setNote(initialNote);
    }
  }, [initialNote, isOpen]);

  if (!isOpen || !habit) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(note.trim());
    onClose();
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="md:max-w-md"
      panelClassName="p-5 pt-0 md:pt-5"
    >
      <div className="pt-1 md:pt-0">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#246FE0]" />
            <div>
              <h3 className="text-sm font-bold text-[#202020] dark:text-[#EDEDED]">
                Diario · {habit.icon} {habit.name}
              </h3>
              <p className="text-[11px] text-[#777777]">{date}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#777777] hover:bg-[#F2F2F2] dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void onSave(note.trim()).then(onClose);
            }
          }}
          className="space-y-3"
        >
          <textarea
            autoFocus
            rows={4}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Come è andata oggi? Annota sensazioni, carichi o progressi..."
            className="w-full rounded-xl border border-[#DDDDDD] bg-[#FCFAF8] p-3 text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-[#F3F3F3] px-3.5 py-2 text-xs font-semibold text-[#555555] hover:bg-[#E7E7E7] dark:bg-[#333333] dark:text-[#CCCCCC]"
            >
              Salta
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#DC4C3E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C53727]"
            >
              Salva nota
            </button>
          </div>
        </form>
      </div>
    </BottomSheet>
  );
};
