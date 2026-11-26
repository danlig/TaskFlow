import React, { useState } from 'react';
import { Inbox, Plus } from 'lucide-react';
import { INBOX_PROJECT_ID, type Label, type Project, type Section, type Task } from '../types/todo';
import { InlineTaskEditor, type TaskComposerValues } from './InlineTaskEditor';
import { TaskItem } from './TaskItem';

interface InboxViewProps {
  tasks: Task[];
  projects: Project[];
  sections: Section[];
  labels: Label[];
  subtaskStatsByParent: Map<string, { total: number; completed: number }>;
  onCreateTask: (values: TaskComposerValues) => Promise<void>;
  onUpdateTask: (id: string, values: TaskComposerValues) => Promise<void>;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onDeleteTask: (task: Task) => void;
}

export const InboxView: React.FC<InboxViewProps> = ({
  tasks,
  projects,
  sections,
  labels,
  subtaskStatsByParent,
  onCreateTask,
  onUpdateTask,
  onToggleComplete,
  onOpenDetail,
  onDeleteTask,
}) => {
  const [adding, setAdding] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);

  const inboxTasks = tasks
    .filter((t) => !t.isCompleted && t.parentId === null && t.projectId === INBOX_PROJECT_ID)
    .sort((a, b) => a.order - b.order);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-3 pb-6 sm:px-8 sm:py-6">
      <div className="mb-4 flex items-center justify-between sm:mb-5">
        <div>
          <h1 className="hidden text-2xl font-bold tracking-tight md:block">Inbox</h1>
          <p className="text-xs text-[#777777] md:mt-0.5 dark:text-[#999999]">
            {inboxTasks.length} {inboxTasks.length === 1 ? 'attività' : 'attività'}
          </p>
        </div>
      </div>

      <div>
        {inboxTasks.map((task) =>
          editingTaskId === task.id ? (
            <div key={task.id} className="my-2">
              <InlineTaskEditor
                projects={projects}
                sections={sections}
                labels={labels}
                initialTask={task}
                submitLabel="Salva"
                onSubmit={async (values) => {
                  await onUpdateTask(task.id, values);
                  setEditingTaskId(null);
                }}
                onCancel={() => setEditingTaskId(null)}
              />
            </div>
          ) : (
            <TaskItem
              key={task.id}
              task={task}
              labels={labels}
              subtaskStats={subtaskStatsByParent.get(task.id)}
              onToggleComplete={onToggleComplete}
              onOpenDetail={onOpenDetail}
              onEditInline={(t) => setEditingTaskId(t.id)}
              onDelete={onDeleteTask}
            />
          )
        )}
      </div>

      <div className="mt-3 hidden md:block">
        {adding ? (
          <InlineTaskEditor
            projects={projects}
            sections={sections}
            labels={labels}
            defaultProjectId={INBOX_PROJECT_ID}
            onSubmit={async (values) => {
              await onCreateTask(values);
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="group flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-[#777777] transition-colors hover:text-[#DC4C3E] dark:text-[#999999]"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full text-[#DC4C3E] group-hover:bg-[#DC4C3E] group-hover:text-white">
              <Plus className="h-4 w-4" />
            </span>
            <span>Aggiungi attività</span>
          </button>
        )}
      </div>

      {inboxTasks.length === 0 && !adding && (
        <div className="mt-12 flex flex-col items-center justify-center text-center">
          <Inbox className="mb-3 h-12 w-12 text-[#DC4C3E]/40" />
          <p className="text-sm font-semibold">La tua Inbox è libera</p>
          <p className="mt-1 hidden max-w-xs text-xs text-[#777777] md:block dark:text-[#999999]">
            Annota subito idee e impegni premendo Q o cliccando su Aggiungi attività.
          </p>
          <p className="mt-1 max-w-xs text-xs text-[#777777] md:hidden dark:text-[#999999]">
            Tocca il pulsante + in basso a destra per aggiungere subito un’attività.
          </p>
        </div>
      )}
    </div>
  );
};
