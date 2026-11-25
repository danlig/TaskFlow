import React from 'react';
import { X } from 'lucide-react';
import type { Label, Project, Section } from '../types/todo';
import { InlineTaskEditor, type TaskComposerValues } from './InlineTaskEditor';

interface QuickAddModalProps {
  isOpen: boolean;
  projects: Project[];
  sections: Section[];
  labels: Label[];
  defaultProjectId: string;
  defaultDueDate?: string | null;
  onCreateTask: (values: TaskComposerValues) => Promise<void>;
  onClose: () => void;
}

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
  isOpen,
  projects,
  sections,
  labels,
  defaultProjectId,
  defaultDueDate,
  onCreateTask,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center bg-black/40 px-4 pt-16 sm:pt-24"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-white p-4 shadow-2xl dark:bg-[#252525]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold tracking-wide text-[#777777] uppercase dark:text-[#999999]">
            Aggiunta rapida (NLP italiano attivo)
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[#777777] hover:bg-[#F2F2F2] dark:hover:bg-[#333333]"
            aria-label="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <InlineTaskEditor
          projects={projects}
          sections={sections}
          labels={labels}
          defaultProjectId={defaultProjectId}
          defaultDueDate={defaultDueDate}
          submitLabel="Aggiungi attività"
          onSubmit={async (values) => {
            await onCreateTask(values);
            onClose();
          }}
          onCancel={onClose}
        />

        <p className="mt-2.5 text-[11px] text-[#888888] dark:text-[#777777]">
          Suggerimento: scrivi ad esempio{' '}
          <code className="rounded bg-[#F3F3F3] px-1 py-0.5 dark:bg-[#1E1E1E]">
            Chiamare Marco domani alle 15 p1 @veloce
          </code>
        </p>
      </div>
    </div>
  );
};
