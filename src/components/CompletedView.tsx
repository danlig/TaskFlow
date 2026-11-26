import React, { useMemo } from 'react';
import { CheckCircle2, RotateCcw } from 'lucide-react';
import type { Label, Project, Task } from '../types/todo';
import { formatCompletedDayHeading } from '../utils/dateUtils';
import { TaskItem } from './TaskItem';

interface CompletedViewProps {
  tasks: Task[];
  projects: Project[];
  labels: Label[];
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onDelete: (task: Task) => void;
}

export const CompletedView: React.FC<CompletedViewProps> = ({
  tasks,
  projects,
  labels,
  onToggleComplete,
  onOpenDetail,
  onDelete,
}) => {
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const completedGroups = useMemo(() => {
    const completed = tasks
      .filter((t) => t.isCompleted)
      .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));

    const groups = new Map<string, Task[]>();
    for (const t of completed) {
      const heading = formatCompletedDayHeading(t.completedAt ?? t.createdAt);
      const arr = groups.get(heading) ?? [];
      arr.push(t);
      groups.set(heading, arr);
    }
    return [...groups.entries()];
  }, [tasks]);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-3 pb-6 sm:px-8 sm:py-6">
      <div className="mb-5 flex items-center justify-between sm:mb-6">
        <div>
          <h1 className="hidden text-2xl font-bold tracking-tight md:block">Attività completate</h1>
          <p className="text-xs text-[#777777] md:mt-1 dark:text-[#999999]">
            Clicca sul cerchio di un’attività per ripristinarla.
          </p>
        </div>
      </div>

      {completedGroups.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#E5E5E5] py-16 text-center dark:border-[#333333]">
          <CheckCircle2 className="mb-3 h-10 w-10 text-[#CCCCCC] dark:text-[#555555]" />
          <p className="text-sm font-medium text-[#555555] dark:text-[#BBBBBB]">
            Nessuna attività completata finora
          </p>
          <p className="mt-1 text-xs text-[#888888]">
            Le attività completate appariranno qui in ordine cronologico.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {completedGroups.map(([dayLabel, groupTasks]) => (
            <section key={dayLabel}>
              <h2 className="mb-2 flex items-center gap-2 border-b border-[#EEEEEE] pb-1.5 text-xs font-bold tracking-wide text-[#555555] uppercase dark:border-[#2F2F2F] dark:text-[#AAAAAA]">
                <span>{dayLabel}</span>
                <span className="font-normal text-[#888888]">({groupTasks.length})</span>
              </h2>
              <div>
                {groupTasks.map((task) => (
                  <div key={task.id} className="relative">
                    <TaskItem
                      task={task}
                      project={projectsById.get(task.projectId)}
                      labels={labels}
                      showProjectBadge
                      onToggleComplete={onToggleComplete}
                      onOpenDetail={onOpenDetail}
                      onDelete={onDelete}
                    />
                    <button
                      type="button"
                      onClick={() => onToggleComplete(task)}
                      title="Ripristina attività"
                      className="sr-only"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
