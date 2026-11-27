import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  ChevronRight,
  Clock,
  Flag,
  FolderKanban,
  Plus,
  Repeat,
  Sparkles,
  Tag,
  Timer,
  Trash2,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { usePomodoro } from '../context/PomodoroContext';
import {
  isCollaborativeProject,
  PRIORITY_CONFIG,
  type Label,
  type Priority,
  type Project,
  type RecurrenceType,
  type Section,
  type Task,
} from '../types/todo';
import { createTask, updateTask } from '../db/database';
import { getTodayISO } from '../utils/dateUtils';
import { parseTaskInput } from '../utils/nlpParser';
import { BottomSheet } from './BottomSheet';
import { TaskCheckbox } from './TaskCheckbox';

interface TaskDetailModalProps {
  task: Task | null;
  allTasks: Task[];
  projects: Project[];
  sections: Section[];
  labels: Label[];
  onToggleComplete: (task: Task) => void;
  onDeleteTask: (task: Task) => void;
  onSelectTask: (task: Task) => void;
  onClose: () => void;
}

export const TaskDetailModal: React.FC<TaskDetailModalProps> = ({
  task,
  allTasks,
  projects,
  sections,
  labels,
  onToggleComplete,
  onDeleteTask,
  onSelectTask,
  onClose,
}) => {
  const { startForTask } = usePomodoro();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (task) {
      setTitle(task.title);
      setDescription(task.description);
      setAddingSubtask(false);
      setNewSubtaskTitle('');
      setConfirmDelete(false);
    }
  }, [task?.id, task?.title, task?.description]);

  const project = task ? projects.find((p) => p.id === task.projectId) : undefined;
  const isReadOnly = project?.shareRole === 'viewer';

  useEffect(() => {
    if (!task) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isReadOnly) return;

      if (confirmDelete) {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          onDeleteTask(task);
          onClose();
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setConfirmDelete(false);
          return;
        }
        return;
      }

      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName.toLowerCase() === 'input' ||
          target.tagName.toLowerCase() === 'textarea' ||
          target.tagName.toLowerCase() === 'select' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        titleInputRef.current?.focus();
        titleInputRef.current?.select();
      } else if (e.key === 'Delete') {
        e.preventDefault();
        e.stopPropagation();
        setConfirmDelete(true);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirmDelete, isReadOnly, onClose, onDeleteTask, task]);

  if (!task) return null;

  const isSharedProject = Boolean(project?.shareRole && project.shareRole !== 'owner');
  const isCollaborative = isCollaborativeProject(project);
  const projectMembers = project?.members ?? [];
  const editableProjects = projects.filter((p) => !p.shareRole || p.shareRole === 'owner');
  const parentTask = task.parentId ? allTasks.find((t) => t.id === task.parentId) : undefined;
  const projectSections = sections
    .filter((s) => s.projectId === task.projectId)
    .sort((a, b) => a.order - b.order);
  const subtasks = allTasks
    .filter((t) => t.parentId === task.id)
    .sort((a, b) => Number(a.isCompleted) - Number(b.isCompleted) || a.order - b.order);

  const parsedTitle =
    !isReadOnly && title.trim() !== task.title
      ? parseTaskInput(title, editableProjects, isSharedProject ? [] : labels)
      : {
          cleanTitle: title.trim(),
          dueDate: null,
          dueTime: null,
          recurrence: null,
          priority: null,
          projectId: null,
          labelIds: [] as string[],
          tokens: [],
        };

  const commitTitle = async () => {
    if (isReadOnly) {
      setTitle(task.title);
      return;
    }
    const trimmed = title.trim();
    if (!trimmed) {
      setTitle(task.title);
      return;
    }

    if (parsedTitle.tokens.length > 0) {
      const nextTitle = parsedTitle.cleanTitle || trimmed;
      const patch: Partial<Task> = { title: nextTitle };
      if (parsedTitle.dueDate !== null) patch.dueDate = parsedTitle.dueDate;
      if (parsedTitle.dueTime !== null) patch.dueTime = parsedTitle.dueTime;
      if (parsedTitle.recurrence !== null) patch.recurrence = parsedTitle.recurrence;
      if (parsedTitle.priority !== null) patch.priority = parsedTitle.priority;
      if (!isSharedProject && parsedTitle.projectId !== null && parsedTitle.projectId !== task.projectId) {
        patch.projectId = parsedTitle.projectId;
        patch.sectionId = null;
      }
      if (!isSharedProject && parsedTitle.labelIds.length > 0) {
        patch.labelIds = Array.from(new Set([...task.labelIds, ...parsedTitle.labelIds]));
      }
      setTitle(nextTitle);
      await updateTask(task.id, patch);
      return;
    }

    if (trimmed !== task.title) {
      await updateTask(task.id, { title: trimmed });
    } else {
      setTitle(task.title);
    }
  };

  const commitDescription = async () => {
    if (isReadOnly) {
      setDescription(task.description);
      return;
    }
    const trimmed = description.trim();
    if (trimmed !== task.description) {
      await updateTask(task.id, { description: trimmed });
    }
  };

  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    const trimmed = newSubtaskTitle.trim();
    if (!trimmed) return;
    await createTask({
      title: trimmed,
      projectId: task.projectId,
      sectionId: task.sectionId,
      parentId: task.id,
      priority: 4,
    });
    setNewSubtaskTitle('');
  };

  const handleSaveAndClose = async () => {
    await commitTitle();
    await commitDescription();
    onClose();
  };

  return (
    <BottomSheet
      isOpen={Boolean(task)}
      onClose={onClose}
      maxWidthClass="md:max-w-3xl"
      desktopAlign="center"
      panelClassName="bg-white dark:bg-[#1E1E1E]"
    >
      <div
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            void handleSaveAndClose();
          }
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
      {/* Top bar */}
      <div className="flex items-center justify-between border-b border-[#EEEEEE] px-5 py-3 dark:border-[#2F2F2F]">
        <div className="flex min-w-0 items-center gap-2 text-xs text-[#666666] dark:text-[#AAAAAA]">
          <FolderKanban className="h-4 w-4 shrink-0" style={{ color: project?.color ?? '#246FE0' }} />
          <span className="truncate font-medium">{project?.name ?? 'Inbox'}</span>
          {parentTask && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              <button
                type="button"
                onClick={() => onSelectTask(parentTask)}
                className="max-w-[160px] truncate hover:text-[#DC4C3E] hover:underline"
              >
                {parentTask.title}
              </button>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              startForTask(task.id);
              onClose();
            }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]"
            title="Avvia Pomodoro per questa attività"
          >
            <Timer className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Pomodoro</span>
          </button>
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => {
                onDeleteTask(task);
                onClose();
              }}
              className="rounded-lg p-2 text-[#777777] hover:bg-red-50 hover:text-[#D1453B] md:p-1.5 dark:hover:bg-red-950/30"
              title="Elimina attività"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1.5 dark:hover:bg-[#2C2C2C]"
            aria-label="Chiudi dettaglio"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Conferma eliminazione da tastiera (DEL -> ENTER) */}
      {confirmDelete && !isReadOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D1453B]/30 bg-red-50 px-5 py-2.5 text-xs dark:bg-red-950/30">
          <span className="font-medium text-[#B3261E] dark:text-[#FF8A80]">
            Eliminare “{task.title}”? Premi <kbd className="rounded border border-current/30 px-1 py-0.5 text-[10px]">Invio</kbd> per confermare o <kbd className="rounded border border-current/30 px-1 py-0.5 text-[10px]">Esc</kbd> per annullare.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-1 font-semibold text-[#555555] hover:bg-[#F5F5F5] dark:border-[#444444] dark:bg-[#262626] dark:text-[#CCCCCC]"
            >
              Annulla
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteTask(task);
                onClose();
              }}
              className="rounded-lg bg-[#D1453B] px-2.5 py-1 font-semibold text-white hover:bg-[#B3261E]"
            >
              Elimina
            </button>
          </div>
        </div>
      )}

      {/* 2-column body */}
      <div className="grid flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[1fr_250px]">
        {/* Colonna sinistra: titolo, descrizione, sotto-task */}
        <div className="p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div className="mt-1">
              <TaskCheckbox
                priority={task.priority}
                checked={task.isCompleted}
                disabled={isReadOnly}
                onToggle={() => onToggleComplete(task)}
              />
            </div>
            <div className="min-w-0 flex-1">
              <input
                ref={titleInputRef}
                type="text"
                readOnly={isReadOnly}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                className={`w-full bg-transparent text-lg font-semibold outline-none ${
                  task.isCompleted
                    ? 'text-[#888888] line-through'
                    : 'text-[#202020] dark:text-[#EDEDED]'
                }`}
              />
              {parsedTitle.tokens.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-md bg-[#FCFAF8] px-2 py-1 text-[11px] text-[#666666] dark:bg-[#262626] dark:text-[#AAAAAA]">
                  <Sparkles className="h-3 w-3 text-[#DC4C3E]" />
                  <span>NLP:</span>
                  {parsedTitle.tokens.map((tok, i) => (
                    <span
                      key={`${tok.kind}-${i}`}
                      className="rounded bg-[#DC4C3E]/10 px-1.5 py-0.5 font-medium text-[#DC4C3E] dark:text-[#FF8A80]"
                    >
                      {tok.display}
                    </span>
                  ))}
                </div>
              )}
              <textarea
                readOnly={isReadOnly}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onBlur={commitDescription}
                placeholder={isReadOnly ? 'Nessuna descrizione.' : 'Aggiungi una descrizione o note...'}
                rows={3}
                className="mt-2 w-full resize-y rounded-lg border border-transparent bg-transparent p-1.5 text-base text-[#444444] placeholder-[#AAAAAA] outline-none focus:border-[#E0E0E0] focus:bg-[#FCFAF8] sm:text-sm dark:text-[#CCCCCC] dark:placeholder-[#666666] dark:focus:border-[#3A3A3A] dark:focus:bg-[#262626]"
              />
            </div>
          </div>

          {/* Sotto-task */}
          <div className="mt-6 border-t border-[#EEEEEE] pt-4 dark:border-[#2F2F2F]">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold tracking-wide text-[#666666] uppercase dark:text-[#AAAAAA]">
                Sotto-attività ({subtasks.filter((s) => s.isCompleted).length}/{subtasks.length})
              </h3>
            </div>

            <div className="space-y-1">
              {subtasks.map((sub) => (
                <div
                  key={sub.id}
                  className="group flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-[#F7F7F7] sm:py-1.5 dark:hover:bg-[#262626]"
                >
                  <TaskCheckbox
                    priority={sub.priority}
                    checked={sub.isCompleted}
                    size="sm"
                    disabled={isReadOnly}
                    onToggle={() => onToggleComplete(sub)}
                  />
                  <button
                    type="button"
                    onClick={() => onSelectTask(sub)}
                    className={`flex-1 truncate text-left text-sm ${
                      sub.isCompleted
                        ? 'text-[#888888] line-through'
                        : 'text-[#202020] dark:text-[#EDEDED]'
                    }`}
                  >
                    {sub.title}
                  </button>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={() => onDeleteTask(sub)}
                      className="rounded p-2 text-[#999999] opacity-100 hover:text-[#D1453B] md:p-1 md:opacity-0 md:group-hover:opacity-100"
                      title="Elimina sotto-attività"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {!isReadOnly &&
              (addingSubtask ? (
              <form onSubmit={handleAddSubtask} className="mt-2 flex items-center gap-2">
                <input
                  type="text"
                  autoFocus
                  value={newSubtaskTitle}
                  onChange={(e) => setNewSubtaskTitle(e.target.value)}
                  placeholder="Titolo sotto-attività..."
                  className="flex-1 rounded-lg border border-[#DDDDDD] bg-transparent px-3 py-2 text-base outline-none focus:border-[#DC4C3E] sm:py-1.5 sm:text-sm dark:border-[#3A3A3A]"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#DC4C3E] px-3 py-2 text-xs font-semibold text-white hover:bg-[#C53727] sm:py-1.5"
                >
                  Aggiungi
                </button>
                <button
                  type="button"
                  onClick={() => setAddingSubtask(false)}
                  className="rounded-lg px-2.5 py-2 text-xs text-[#666666] hover:bg-[#F0F0F0] sm:py-1.5 dark:text-[#AAAAAA] dark:hover:bg-[#303030]"
                >
                  Chiudi
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAddingSubtask(true)}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium text-[#666666] hover:bg-[#F5F5F5] hover:text-[#DC4C3E] sm:py-1.5 dark:text-[#AAAAAA] dark:hover:bg-[#2A2A2A]"
              >
                <Plus className="h-3.5 w-3.5" />
                Aggiungi sotto-attività
              </button>
            ))}
          </div>
        </div>

        {/* Colonna destra: metadati */}
        <aside className="space-y-4 border-t border-[#EEEEEE] bg-[#FCFAF8] p-4 text-xs md:border-t-0 md:border-l dark:border-[#2F2F2F] dark:bg-[#262626]">
          <div>
            <label className="mb-1 block font-semibold text-[#666666] dark:text-[#AAAAAA]">
              Progetto
            </label>
            {isSharedProject ? (
              <div className="rounded-lg border border-[#E0E0E0] bg-white px-2.5 py-2 text-xs font-medium text-[#555555] dark:border-[#3A3A3A] dark:bg-[#1E1E1E] dark:text-[#CCCCCC]">
                {project?.name ?? 'Progetto condiviso'} (@{project?.ownerUsername})
              </div>
            ) : (
              <select
                value={task.projectId}
                disabled={isReadOnly}
                onChange={async (e) => {
                  await updateTask(task.id, { projectId: e.target.value, sectionId: null });
                }}
                className="w-full rounded-lg border border-[#E0E0E0] bg-white px-2.5 py-2.5 text-base outline-none disabled:opacity-60 sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              >
                {editableProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {projectSections.length > 0 && (
            <div>
              <label className="mb-1 block font-semibold text-[#666666] dark:text-[#AAAAAA]">
                Sezione
              </label>
              <select
                value={task.sectionId ?? ''}
                disabled={isReadOnly}
                onChange={async (e) => {
                  await updateTask(task.id, { sectionId: e.target.value || null });
                }}
                className="w-full rounded-lg border border-[#E0E0E0] bg-white px-2.5 py-2.5 text-base outline-none disabled:opacity-60 sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              >
                <option value="">Senza sezione</option>
                {projectSections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-1 flex items-center gap-1.5 font-semibold text-[#666666] dark:text-[#AAAAAA]">
              <Calendar className="h-3.5 w-3.5" /> Scadenza
            </label>
            <input
              type="date"
              disabled={isReadOnly}
              value={task.dueDate ?? ''}
              onChange={async (e) => {
                const val = e.target.value || null;
                await updateTask(task.id, {
                  dueDate: val,
                  dueTime: val ? task.dueTime : null,
                });
              }}
              className="w-full rounded-lg border border-[#E0E0E0] bg-white px-2.5 py-2.5 text-base outline-none disabled:opacity-60 sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
            />
          </div>

          <div>
            <label className="mb-1 flex items-center gap-1.5 font-semibold text-[#666666] dark:text-[#AAAAAA]">
              <Clock className="h-3.5 w-3.5" /> Orario (promemoria)
            </label>
            <input
              type="time"
              disabled={isReadOnly}
              value={task.dueTime ?? ''}
              onChange={async (e) => {
                const val = e.target.value || null;
                await updateTask(task.id, {
                  dueTime: val,
                  dueDate: val && !task.dueDate ? getTodayISO() : task.dueDate,
                });
              }}
              className="w-full rounded-lg border border-[#E0E0E0] bg-white px-2.5 py-2.5 text-base outline-none disabled:opacity-60 sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
            />
          </div>

          <div>
            <label className="mb-1 flex items-center gap-1.5 font-semibold text-[#666666] dark:text-[#AAAAAA]">
              <Clock className="h-3.5 w-3.5" /> Durata stimata
            </label>
            <select
              disabled={isReadOnly}
              value={task.estimatedMinutes ?? ''}
              onChange={async (e) => {
                const val = e.target.value ? Number(e.target.value) : null;
                await updateTask(task.id, { estimatedMinutes: val });
              }}
              className="w-full rounded-lg border border-[#E0E0E0] bg-white px-2.5 py-2.5 text-base outline-none disabled:opacity-60 sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
            >
              <option value="">Automatica</option>
              <option value="15">15 minuti</option>
              <option value="30">30 minuti</option>
              <option value="45">45 minuti</option>
              <option value="60">1 ora</option>
              <option value="90">1 ora 30 min</option>
              <option value="120">2 ore</option>
              <option value="180">3 ore</option>
            </select>
          </div>

          <div>
            <label className="mb-1 flex items-center gap-1.5 font-semibold text-[#666666] dark:text-[#AAAAAA]">
              <Repeat className="h-3.5 w-3.5" /> Ricorrenza
            </label>
            <select
              disabled={isReadOnly}
              value={task.recurrence?.type ?? ''}
              onChange={async (e) => {
                const val = e.target.value as RecurrenceType | '';
                await updateTask(task.id, {
                  recurrence: val ? { type: val, interval: 1 } : null,
                  dueDate: val && !task.dueDate ? getTodayISO() : task.dueDate,
                });
              }}
              className="w-full rounded-lg border border-[#E0E0E0] bg-white px-2.5 py-2.5 text-base outline-none disabled:opacity-60 sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
            >
              <option value="">Nessuna</option>
              <option value="daily">Ogni giorno</option>
              <option value="weekly">Ogni settimana</option>
              <option value="monthly">Ogni mese</option>
              <option value="yearly">Ogni anno</option>
            </select>
          </div>

          <div>
            <label className="mb-1 flex items-center gap-1.5 font-semibold text-[#666666] dark:text-[#AAAAAA]">
              <Flag className="h-3.5 w-3.5" /> Priorità
            </label>
            <div className="grid grid-cols-4 gap-1.5 sm:gap-1">
              {([1, 2, 3, 4] as Priority[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={isReadOnly}
                  onClick={async () => updateTask(task.id, { priority: p })}
                  className={`rounded-lg border py-2.5 text-center font-semibold transition-colors disabled:cursor-default sm:py-1.5 ${
                    task.priority === p
                      ? 'border-current'
                      : 'border-[#E0E0E0] bg-white dark:border-[#3A3A3A] dark:bg-[#1E1E1E]'
                  }`}
                  style={
                    task.priority === p
                      ? {
                          color: PRIORITY_CONFIG[p].color,
                          backgroundColor: PRIORITY_CONFIG[p].bgTint,
                        }
                      : { color: PRIORITY_CONFIG[p].color }
                  }
                >
                  {PRIORITY_CONFIG[p].shortLabel}
                </button>
              ))}
            </div>
          </div>

          {isCollaborative && projectMembers.length > 0 && (
            <div>
              <label className="mb-1 flex items-center gap-1.5 font-semibold text-[#666666] dark:text-[#AAAAAA]">
                <UserCheck className="h-3.5 w-3.5" /> Assegnata a
              </label>
              <select
                value={task.assignedToUserId ?? ''}
                disabled={isReadOnly}
                onChange={async (e) => {
                  const nextId = e.target.value || null;
                  const member = nextId
                    ? projectMembers.find((m) => m.userId === nextId) ?? null
                    : null;
                  await updateTask(task.id, {
                    assignedToUserId: member?.userId ?? null,
                    assignedToUsername: member?.username ?? null,
                  });
                }}
                className="w-full rounded-lg border border-[#E0E0E0] bg-white px-2.5 py-2.5 text-base outline-none disabled:opacity-60 sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              >
                <option value="">Nessuno</option>
                {projectMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    @{m.username}
                    {m.role === 'owner' ? ' (Proprietario)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isCollaborative && task.createdByUsername && (
            <div className="flex items-center justify-between rounded-lg border border-[#E8E5E0] bg-white px-2.5 py-2 text-xs dark:border-[#333333] dark:bg-[#1E1E1E]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#666666] dark:text-[#AAAAAA]">
                <User className="h-3.5 w-3.5" />
                Creata da
              </span>
              <span className="font-medium text-[#202020] dark:text-[#EDEDED]">
                @{task.createdByUsername}
              </span>
            </div>
          )}

          {!isSharedProject && (
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 font-semibold text-[#666666] dark:text-[#AAAAAA]">
                <Tag className="h-3.5 w-3.5" /> Etichette
              </label>
              {labels.length === 0 ? (
                <p className="text-[#888888]">Nessuna etichetta.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {labels.map((lbl) => {
                    const active = task.labelIds.includes(lbl.id);
                    return (
                      <button
                        key={lbl.id}
                        type="button"
                        onClick={async () => {
                          const next = active
                            ? task.labelIds.filter((id) => id !== lbl.id)
                            : [...task.labelIds, lbl.id];
                          await updateTask(task.id, { labelIds: next });
                        }}
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors sm:px-2 sm:py-0.5 sm:text-[11px] ${
                          active
                            ? 'border-current'
                            : 'border-[#DDDDDD] bg-white text-[#666666] dark:border-[#3A3A3A] dark:bg-[#1E1E1E] dark:text-[#AAAAAA]'
                        }`}
                        style={
                          active
                            ? { color: lbl.color, backgroundColor: `${lbl.color}20` }
                            : undefined
                        }
                      >
                        @{lbl.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
      </div>
    </BottomSheet>
  );
};
