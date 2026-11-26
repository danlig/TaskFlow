import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Hash, Search, Tag, X } from 'lucide-react';
import type { Label, Project, Task, ViewSelection } from '../types/todo';
import { formatDueDateLabel } from '../utils/dateUtils';
import { TaskCheckbox } from './TaskCheckbox';

interface SearchModalProps {
  isOpen: boolean;
  tasks: Task[];
  projects: Project[];
  labels: Label[];
  onToggleComplete: (task: Task) => void;
  onSelectTask: (task: Task) => void;
  onSelectView: (view: ViewSelection) => void;
  onClose: () => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  tasks,
  projects,
  labels,
  onToggleComplete,
  onSelectTask,
  onSelectView,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  const q = query.trim().toLowerCase();

  const matchedTasks = useMemo(() => {
    if (!q) return tasks.filter((t) => !t.isCompleted).slice(0, 6);
    return tasks
      .filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [tasks, q]);

  const matchedProjects = useMemo(() => {
    if (!q) return projects.slice(0, 4);
    return projects.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 6);
  }, [projects, q]);

  const matchedLabels = useMemo(() => {
    if (!q) return labels.slice(0, 4);
    return labels.filter((l) => l.name.toLowerCase().includes(q)).slice(0, 6);
  }, [labels, q]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-stretch justify-center bg-black/45 p-0 md:items-start md:px-4 md:pt-20"
      onClick={onClose}
    >
      <div
        className="flex h-[100dvh] w-full flex-col overflow-hidden rounded-none bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-2xl md:h-auto md:max-h-[75vh] md:max-w-xl md:rounded-2xl md:pt-0 md:pb-0 dark:bg-[#252525]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[#EEEEEE] px-4 py-3 dark:border-[#333333]">
          <Search className="h-5 w-5 text-[#888888] md:h-4 md:w-4" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cerca attività, progetti o etichette..."
            className="flex-1 bg-transparent text-base outline-none md:text-sm"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
            aria-label="Chiudi ricerca"
          >
            <X className="h-5 w-5 md:h-4 md:w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-3">
          {/* Attività */}
          <div>
            <div className="mb-1 px-2 text-[11px] font-semibold tracking-wide text-[#777777] uppercase">
              Attività ({matchedTasks.length})
            </div>
            {matchedTasks.length === 0 ? (
              <p className="px-2 py-2 text-xs text-[#888888]">Nessuna attività trovata.</p>
            ) : (
              <div className="space-y-0.5">
                {matchedTasks.map((t) => {
                  const proj = projects.find((p) => p.id === t.projectId);
                  const dateInfo = formatDueDateLabel(t.dueDate, t.dueTime);
                  return (
                    <div
                      key={t.id}
                      onClick={() => {
                        onSelectTask(t);
                        onClose();
                      }}
                      className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-3 hover:bg-[#F5F5F5] md:gap-2.5 md:py-2 dark:hover:bg-[#303030]"
                    >
                      <TaskCheckbox
                        priority={t.priority}
                        checked={t.isCompleted}
                        size="sm"
                        onToggle={() => onToggleComplete(t)}
                      />
                      <div className="min-w-0 flex-1">
                        <div
                          className={`truncate text-sm ${
                            t.isCompleted ? 'text-[#888888] line-through' : ''
                          }`}
                        >
                          {t.title}
                        </div>
                      </div>
                      {t.dueDate && (
                        <span className="text-xs text-[#777777]">{dateInfo.text}</span>
                      )}
                      {proj && (
                        <span className="inline-flex items-center gap-1 text-xs text-[#777777]">
                          <Hash className="h-3 w-3" style={{ color: proj.color }} />
                          {proj.name}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Progetti */}
          {matchedProjects.length > 0 && (
            <div>
              <div className="mb-1 px-2 text-[11px] font-semibold tracking-wide text-[#777777] uppercase">
                Progetti
              </div>
              <div className="space-y-0.5">
                {matchedProjects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectView(p.isInbox ? { type: 'inbox' } : { type: 'project', projectId: p.id });
                      onClose();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm hover:bg-[#F5F5F5] dark:hover:bg-[#303030]"
                  >
                    <Hash className="h-4 w-4" style={{ color: p.color }} />
                    <span>{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Etichette */}
          {matchedLabels.length > 0 && (
            <div>
              <div className="mb-1 px-2 text-[11px] font-semibold tracking-wide text-[#777777] uppercase">
                Etichette
              </div>
              <div className="flex flex-wrap gap-1.5 px-2">
                {matchedLabels.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => {
                      onSelectView({ type: 'label', labelId: l.id });
                      onClose();
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-[#E5E5E5] px-2.5 py-1 text-xs hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:hover:bg-[#303030]"
                  >
                    <Tag className="h-3 w-3" style={{ color: l.color }} />
                    {l.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
