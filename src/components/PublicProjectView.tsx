import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  Hash,
  ListTree,
  Repeat,
} from 'lucide-react';
import { api } from '../api/client';
import type { PublicProjectPayload, Task } from '../types/todo';
import { formatDueDateLabel } from '../utils/dateUtils';
import { formatRecurrenceItalian } from '../utils/recurrence';
import { TaskCheckbox } from './TaskCheckbox';

interface PublicProjectViewProps {
  token: string;
  onExit: () => void;
}

export const PublicProjectView: React.FC<PublicProjectViewProps> = ({ token, onExit }) => {
  const [data, setData] = useState<PublicProjectPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getPublicProject(token)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Progetto non disponibile');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const subtasksByParent = useMemo(() => {
    const map = new Map<string, Task[]>();
    if (!data) return map;
    for (const t of data.tasks) {
      if (!t.parentId) continue;
      const list = map.get(t.parentId) ?? [];
      list.push(t);
      map.set(t.parentId, list);
    }
    return map;
  }, [data]);

  if (loading) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-white text-sm text-[#777777] dark:bg-[#1E1E1E]">
        Caricamento progetto condiviso...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center gap-4 bg-white px-6 text-center dark:bg-[#1E1E1E] dark:text-[#EDEDED]">
        <div className="rounded-2xl border border-[#EEEEEE] bg-[#FCFAF8] p-6 max-w-md dark:border-[#333333] dark:bg-[#252525]">
          <h1 className="text-base font-bold">Link non valido o disattivato</h1>
          <p className="mt-1.5 text-xs text-[#666666] dark:text-[#AAAAAA]">
            {error ?? 'Questo progetto pubblico non è più disponibile.'}
          </p>
          <button
            type="button"
            onClick={onExit}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#DC4C3E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C53727]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Vai a TaskFlow
          </button>
        </div>
      </div>
    );
  }

  const activeTopTasks = data.tasks
    .filter((t) => !t.isCompleted && t.parentId === null)
    .sort((a, b) => a.order - b.order);
  const completedTopTasks = data.tasks
    .filter((t) => t.isCompleted && t.parentId === null)
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));

  const sections = [...data.sections].sort((a, b) => a.order - b.order);
  const sectionIds = new Set(sections.map((s) => s.id));
  const groupedSections: Array<{ id: string | null; title: string; tasks: Task[] }> = [
    {
      id: null,
      title: sections.length > 0 ? 'Senza sezione' : 'Attività',
      tasks: activeTopTasks.filter((t) => !t.sectionId || !sectionIds.has(t.sectionId)),
    },
    ...sections.map((s) => ({
      id: s.id,
      title: s.name,
      tasks: activeTopTasks.filter((t) => t.sectionId === s.id),
    })),
  ];

  const renderTaskRow = (task: Task) => {
    const dateInfo = formatDueDateLabel(task.dueDate, task.dueTime);
    const subtasks = subtasksByParent.get(task.id) ?? [];
    const completedSubs = subtasks.filter((s) => s.isCompleted).length;

    return (
      <div
        key={task.id}
        className="border-b border-[#F0F0F0] px-2.5 py-3 dark:border-[#2A2A2A]"
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5">
            <TaskCheckbox
              priority={task.priority}
              checked={task.isCompleted}
              disabled
              onToggle={() => {}}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div
              className={`text-sm ${
                task.isCompleted
                  ? 'text-[#888888] line-through dark:text-[#777777]'
                  : 'text-[#202020] dark:text-[#EDEDED]'
              }`}
            >
              {task.title}
            </div>
            {task.description && (
              <p className="mt-0.5 text-xs text-[#666666] dark:text-[#9A9A9A]">
                {task.description}
              </p>
            )}
            {(task.dueDate || task.recurrence || subtasks.length > 0) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-[#666666] dark:text-[#A0A0A0]">
                {subtasks.length > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <ListTree className="h-3.5 w-3.5" />
                    {completedSubs}/{subtasks.length}
                  </span>
                )}
                {task.dueDate && (
                  <span className="inline-flex items-center gap-1 font-medium">
                    <Calendar className="h-3.5 w-3.5" />
                    {dateInfo.text}
                  </span>
                )}
                {task.recurrence && (
                  <span className="inline-flex items-center gap-1">
                    <Repeat className="h-3 w-3" />
                    {formatRecurrenceItalian(task.recurrence)}
                  </span>
                )}
              </div>
            )}

            {subtasks.length > 0 && (
              <div className="mt-2 space-y-1 border-l-2 border-[#EEEEEE] pl-3 dark:border-[#333333]">
                {subtasks.map((sub) => (
                  <div key={sub.id} className="flex items-center gap-2 text-xs">
                    <TaskCheckbox
                      priority={sub.priority}
                      checked={sub.isCompleted}
                      size="sm"
                      disabled
                      onToggle={() => {}}
                    />
                    <span
                      className={
                        sub.isCompleted
                          ? 'text-[#888888] line-through'
                          : 'text-[#333333] dark:text-[#DDDDDD]'
                      }
                    >
                      {sub.title}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-[100dvh] bg-white text-[#202020] dark:bg-[#1E1E1E] dark:text-[#EDEDED]">
      <header className="border-b border-[#EEEEEE] bg-[#FCFAF8] px-4 py-3 sm:px-8 dark:border-[#2F2F2F] dark:bg-[#242424]">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Hash className="h-5 w-5 shrink-0" style={{ color: data.project.color }} />
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold">{data.project.name}</h1>
              <div className="flex items-center gap-2 text-xs text-[#666666] dark:text-[#AAAAAA]">
                <span>Condiviso da @{data.project.ownerUsername}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#246FE0]/10 px-2 py-0.5 text-[11px] font-medium text-[#246FE0] dark:text-[#6EA8FF]">
                  <Eye className="h-3 w-3" />
                  Sola lettura
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E0E0E0] bg-white px-3 py-1.5 text-xs font-semibold hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:bg-[#1E1E1E] dark:hover:bg-[#303030]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Apri TaskFlow
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-8">
        {activeTopTasks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E0E0E0] p-8 text-center text-sm text-[#777777] dark:border-[#3A3A3A]">
            Nessuna attività attiva in questo progetto.
          </div>
        ) : (
          groupedSections.map((group) =>
            group.tasks.length === 0 && group.id === null ? null : (
              <section key={group.id ?? 'none'}>
                {(sections.length > 0 || group.id !== null) && (
                  <h2 className="mb-1 border-b border-[#EEEEEE] pb-1.5 text-sm font-bold dark:border-[#2F2F2F]">
                    {group.title}{' '}
                    <span className="text-xs font-normal text-[#888888]">
                      ({group.tasks.length})
                    </span>
                  </h2>
                )}
                <div>{group.tasks.map(renderTaskRow)}</div>
              </section>
            )
          )
        )}

        {completedTopTasks.length > 0 && (
          <section className="pt-2">
            <button
              type="button"
              onClick={() => setShowCompleted((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-semibold text-[#666666] hover:text-[#202020] dark:text-[#AAAAAA] dark:hover:text-white"
            >
              {showCompleted ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              <CheckCircle2 className="h-3.5 w-3.5 text-[#058527]" />
              Completate ({completedTopTasks.length})
            </button>
            {showCompleted && (
              <div className="mt-2">{completedTopTasks.map(renderTaskRow)}</div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
