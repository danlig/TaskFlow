import React, { useMemo, useState } from 'react';
import { CalendarCheck2, CheckCircle2, Plus } from 'lucide-react';
import { INBOX_PROJECT_ID, type Label, type Project, type Section, type Task } from '../types/todo';
import { getTodayISO, isOverdue } from '../utils/dateUtils';
import { InlineTaskEditor, type TaskComposerValues } from './InlineTaskEditor';
import { TaskItem } from './TaskItem';

interface TodayViewProps {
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
  onRescheduleOverdue: (taskIds: string[]) => Promise<void>;
}

export const TodayView: React.FC<TodayViewProps> = ({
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
  onRescheduleOverdue,
}) => {
  const [adding, setAdding] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [overdueCollapsed, setOverdueCollapsed] = useState(false);

  const todayISO = getTodayISO();
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const { overdueTasks, todayTasks } = useMemo(() => {
    const active = tasks.filter((t) => !t.isCompleted && t.parentId === null);
    const overdue: Task[] = [];
    const today: Task[] = [];

    for (const t of active) {
      if (!t.dueDate) continue;
      if (t.dueDate < todayISO || (t.dueDate === todayISO && isOverdue(t.dueDate, t.dueTime))) {
        if (t.dueDate < todayISO) {
          overdue.push(t);
        } else {
          today.push(t);
        }
      } else if (t.dueDate === todayISO) {
        today.push(t);
      }
    }

    overdue.sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || a.priority - b.priority);
    today.sort((a, b) => a.priority - b.priority || (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99') || a.order - b.order);

    return { overdueTasks: overdue, todayTasks: today };
  }, [tasks, todayISO]);

  const totalCount = overdueTasks.length + todayTasks.length;

  const renderTask = (task: Task) =>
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
        project={projectsById.get(task.projectId)}
        labels={labels}
        subtaskStats={subtaskStatsByParent.get(task.id)}
        showProjectBadge
        onToggleComplete={onToggleComplete}
        onOpenDetail={onOpenDetail}
        onEditInline={(t) => setEditingTaskId(t.id)}
        onDelete={onDeleteTask}
      />
    );

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-3 pb-6 sm:px-8 sm:py-6">
      <div className="mb-5 sm:mb-6">
        <h1 className="hidden text-2xl font-bold tracking-tight md:block">Oggi</h1>
        <div className="flex items-center gap-1.5 text-xs text-[#777777] md:mt-1 dark:text-[#999999]">
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>{totalCount} attività</span>
        </div>
      </div>

      {/* Sezione Scadute */}
      {overdueTasks.length > 0 && (
        <section className="mb-7">
          <div className="mb-2 flex items-center justify-between border-b border-[#EEEEEE] pb-1.5 dark:border-[#2F2F2F]">
            <button
              type="button"
              onClick={() => setOverdueCollapsed((c) => !c)}
              className="flex items-center gap-2 text-sm font-bold text-[#202020] dark:text-[#EDEDED]"
            >
              <span>{overdueCollapsed ? '▸' : '▾'}</span>
              <span>Scadute</span>
              <span className="text-xs font-normal text-[#D1453B]">({overdueTasks.length})</span>
            </button>

            <button
              type="button"
              onClick={() => onRescheduleOverdue(overdueTasks.map((t) => t.id))}
              className="rounded-md px-2 py-1 text-xs font-semibold text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]"
            >
              Riprogramma a oggi
            </button>
          </div>

          {!overdueCollapsed && <div>{overdueTasks.map(renderTask)}</div>}
        </section>
      )}

      {/* Sezione di Oggi */}
      <section>
        {overdueTasks.length > 0 && (
          <h2 className="mb-2 border-b border-[#EEEEEE] pb-1.5 text-sm font-bold dark:border-[#2F2F2F]">
            Oggi
          </h2>
        )}

        <div>{todayTasks.map(renderTask)}</div>

        <div className="mt-3 hidden md:block">
          {adding ? (
            <InlineTaskEditor
              projects={projects}
              sections={sections}
              labels={labels}
              defaultProjectId={INBOX_PROJECT_ID}
              defaultDueDate={todayISO}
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
              <span>Aggiungi attività per oggi</span>
            </button>
          )}
        </div>
      </section>

      {totalCount === 0 && !adding && (
        <div className="mt-12 flex flex-col items-center justify-center text-center">
          <CalendarCheck2 className="mb-3 h-12 w-12 text-[#058527]/50" />
          <p className="text-sm font-semibold">Tutto fatto per oggi!</p>
          <p className="mt-1 max-w-xs text-xs text-[#777777] dark:text-[#999999]">
            Goditi la giornata o pianifica le prossime attività.
          </p>
        </div>
      )}
    </div>
  );
};
