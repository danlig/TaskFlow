import React from 'react';
import { X } from 'lucide-react';
import type { Label, Project, Section } from '../types/todo';
import { BottomSheet } from './BottomSheet';
import { InlineTaskEditor, type TaskComposerValues } from './InlineTaskEditor';

interface QuickAddModalProps {
  isOpen: boolean;
  projects: Project[];
  sections: Section[];
  labels: Label[];
  defaultProjectId: string;
  defaultDueDate?: string | null;
  defaultDueTime?: string | null;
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
  defaultDueTime,
  onCreateTask,
  onClose,
}) => {
  if (!isOpen) return null;

  const editableProjects = projects.filter((p) => p.shareRole !== 'viewer');

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="md:max-w-xl"
      desktopAlign="top"
      panelClassName="p-4 pt-0 md:pt-4"
    >
      <div className="overflow-y-auto pt-1 md:pt-0">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold tracking-wide text-[#777777] uppercase dark:text-[#999999]">
            Aggiunta rapida (NLP italiano attivo)
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
            aria-label="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <InlineTaskEditor
          projects={editableProjects}
          sections={sections}
          labels={labels}
          defaultProjectId={defaultProjectId}
          defaultDueDate={defaultDueDate}
          defaultDueTime={defaultDueTime}
          submitLabel="Aggiungi attività"
          onSubmit={async (values) => {
            await onCreateTask(values);
            onClose();
          }}
          onCancel={onClose}
        />

        <p className="mt-2.5 text-[11px] text-[#888888] dark:text-[#777777]">
          Suggerimento: usa{' '}
          <code className="rounded bg-[#F3F3F3] px-1 py-0.5 dark:bg-[#1E1E1E]">#progetto</code>,{' '}
          <code className="rounded bg-[#F3F3F3] px-1 py-0.5 dark:bg-[#1E1E1E]">@persona</code> /{' '}
          <code className="rounded bg-[#F3F3F3] px-1 py-0.5 dark:bg-[#1E1E1E]">@etichetta</code>,{' '}
          <code className="rounded bg-[#F3F3F3] px-1 py-0.5 dark:bg-[#1E1E1E]">!</code> (priorità),{' '}
          <code className="rounded bg-[#F3F3F3] px-1 py-0.5 dark:bg-[#1E1E1E]">/</code> (scadenza)
        </p>
      </div>
    </BottomSheet>
  );
};
