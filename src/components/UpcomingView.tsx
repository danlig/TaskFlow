import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { INBOX_PROJECT_ID, type Label, type Project, type Section, type Task } from '../types/todo';
import { addDaysISO, formatUpcomingHeading, getTodayISO, getWeekdayShort, parseISODate } from '../utils/dateUtils';
import { InlineTaskEditor, type TaskComposerValues } from './InlineTaskEditor';
import { TaskItem } from './TaskItem';

interface UpcomingViewProps {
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

export const UpcomingView: React.FC<UpcomingViewProps> = ({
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
  const [addingForDay, setAddingForDay] = useState<string | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);

  const todayISO = getTodayISO();
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const days = useMemo(
    () => Array.from({ length: 14 }, (_, idx) => addDaysISO(todayISO, idx)),
    [todayISO]
  );

  const { overdueTasks, tasksByDay } = useMemo(() => {
    const active = tasks.filter((t) => !t.isCompleted && t.parentId === null);
    const overdue: Task[] = [];
    const map = new Map<string, Task[]>();
    for (const d of days) map.set(d, []);

    for (const t of active) {
      if (!t.dueDate) continue;
      if (t.dueDate < todayISO) {
        overdue.push(t);
      } else if (map.has(t.dueDate)) {
        map.get(t.dueDate)!.push(t);
      }
    }

    for (const list of map.values()) {
      list.sort((a, b) => a.priority - b.priority || (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99'));
    }
    return { overdueTasks: overdue, tasksByDay: map };
  }, [tasks, days, todayISO]);

  const scrollToDay = (iso: string) => {
    document.getElementById(`upcoming-day-${iso}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-6 sm:px-8 sm:py-6">
      <h1 className="mb-4 hidden text-2xl font-bold tracking-tight md:block">Prossimi</h1>

      {/* Striscia giorni rapida (14 giorni) */}
      <div className="sticky top-0 z-10 -mx-2 mb-6 flex gap-1.5 overflow-x-auto border-b border-[#EEEEEE] bg-white/95 px-2 py-2.5 backdrop-blur-xs dark:border-[#2F2F2F] dark:bg-[#1E1E1E]/95">
        {days.map((iso) => {
          const dayTasks = tasksByDay.get(iso) ?? [];
          const d = parseISODate(iso);
          const isToday = iso === todayISO;
          return (
            <button
              key={iso}
              type="button"
              onClick={() => scrollToDay(iso)}
              className={`flex min-w-[48px] flex-col items-center rounded-xl px-2 py-1.5 text-xs transition-colors ${
                isToday
                  ? 'bg-[#DC4C3E]/10 font-bold text-[#DC4C3E]'
                  : 'hover:bg-[#F5F5F5] dark:hover:bg-[#2A2A2A]'
              }`}
            >
              <span className="text-[10px] uppercase text-[#777777] dark:text-[#999999]">
                {getWeekdayShort(iso)}
              </span>
              <span className="mt-0.5 text-sm">{d.getDate()}</span>
              <span
                className={`mt-1 h-1.5 w-1.5 rounded-full ${
                  dayTasks.length > 0 ? 'bg-[#DC4C3E]' : 'bg-transparent'
                }`}
              />
            </button>
          );
        })}
      </div>

      {/* Scadute */}
      {overdueTasks.length > 0 && (
        <section className="mb-7">
          <div className="mb-2 flex items-center justify-between border-b border-[#EEEEEE] pb-1.5 dark:border-[#2F2F2F]">
            <h2 className="text-sm font-bold text-[#D1453B]">
              Scadute ({overdueTasks.length})
            </h2>
            <button
              type="button"
              onClick={() => onRescheduleOverdue(overdueTasks.map((t) => t.id))}
              className="rounded-md px-2 py-1 text-xs font-semibold text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]"
            >
              Riprogramma a oggi
            </button>
          </div>
          <div>
            {overdueTasks.map((t) => (
              <TaskItem
                key={t.id}
                task={t}
                project={projectsById.get(t.projectId)}
                labels={labels}
                subtaskStats={subtaskStatsByParent.get(t.id)}
                showProjectBadge
                onToggleComplete={onToggleComplete}
                onOpenDetail={onOpenDetail}
                onDelete={onDeleteTask}
              />
            ))}
          </div>
        </section>
      )}

      {/* Sezioni per ciascuno dei 14 giorni */}
      <div className="space-y-6">
        {days.map((iso) => {
          const dayTasks = tasksByDay.get(iso) ?? [];
          return (
            <section key={iso} id={`upcoming-day-${iso}`} className="scroll-mt-20">
              <h2 className="mb-1 border-b border-[#EEEEEE] pb-1.5 text-sm font-bold text-[#202020] dark:border-[#2F2F2F] dark:text-[#EDEDED]">
                {formatUpcomingHeading(iso)}
              </h2>

              <div>
                {dayTasks.map((task) =>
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
                  )
                )}
              </div>

              {addingForDay === iso ? (
                <div className="mt-2">
                  <InlineTaskEditor
                    projects={projects}
                    sections={sections}
                    labels={labels}
                    defaultProjectId={INBOX_PROJECT_ID}
                    defaultDueDate={iso}
                    onSubmit={async (values) => {
                      await onCreateTask(values);
                      setAddingForDay(null);
                    }}
                    onCancel={() => setAddingForDay(null)}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingForDay(iso)}
                  className="group mt-1 flex items-center gap-1.5 rounded-lg px-1.5 py-2 text-xs text-[#888888] hover:text-[#DC4C3E] sm:py-1.5"
                >
                  <Plus className="h-3.5 w-3.5 text-[#DC4C3E]" />
                  <span>Aggiungi attività</span>
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
};
