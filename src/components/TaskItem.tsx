import React, { useCallback, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  ExternalLink,
  GripVertical,
  Hash,
  ListTree,
  Pencil,
  Repeat,
  Square,
  Tag,
  Timer,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useAuthSync } from '../context/AuthSyncContext';
import { useContextMenu, useLongPress, type ContextMenuItem } from '../context/ContextMenuContext';
import { usePomodoro } from '../context/PomodoroContext';
import { useTaskSelection } from '../context/TaskSelectionContext';
import { useToast } from '../context/ToastContext';
import { bulkCompleteTasks, bulkDeleteTasks, duplicateTask, restoreTasks, undoToggleCompletion, updateTask } from '../db/database';
import { isCollaborativeProject, PRIORITY_CONFIG, type Label, type Priority, type Project, type Task } from '../types/todo';
import { addDaysISO, formatDueDateLabel, getTodayISO } from '../utils/dateUtils';
import { formatRecurrenceItalian } from '../utils/recurrence';
import { triggerHaptic } from '../utils/soundEffects';
import { TaskCheckbox } from './TaskCheckbox';

interface TaskItemProps {
  task: Task;
  project?: Project;
  labels: Label[];
  subtaskStats?: { total: number; completed: number };
  showProjectBadge?: boolean;
  readOnly?: boolean;
  draggableHandleProps?: Record<string, unknown>;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onEditInline?: (task: Task) => void;
  onDelete: (task: Task) => void;
}

export const TaskItem: React.FC<TaskItemProps> = ({
  task,
  project,
  labels,
  subtaskStats,
  showProjectBadge = false,
  readOnly = false,
  draggableHandleProps,
  onToggleComplete,
  onOpenDetail,
  onEditInline,
  onDelete,
}) => {
  const isReadOnly = Boolean(readOnly || project?.shareRole === 'viewer');
  const isCollaborative = isCollaborativeProject(project);
  const projectMembers = project?.members ?? [];
  const { user: currentUser } = useAuthSync();
  const { openContextMenu } = useContextMenu();
  const { startForTask } = usePomodoro();
  const { isSelected, toggleSelect, selectedIds, selectionCount, clearSelection } = useTaskSelection();
  const { showToast } = useToast();
  const selected = isSelected(task.id);

  const dateInfo = formatDueDateLabel(task.dueDate, task.dueTime);
  const dateToneClass =
    dateInfo.tone === 'overdue'
      ? 'text-[#D1453B]'
      : dateInfo.tone === 'today'
        ? 'text-[#058527] dark:text-[#4BB543]'
        : dateInfo.tone === 'tomorrow'
          ? 'text-[#AD6200] dark:text-[#EB8909]'
          : 'text-[#666666] dark:text-[#A0A0A0]';

  const taskLabels = labels.filter((l) => task.labelIds.includes(l.id));

  const [offsetX, setOffsetX] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const swipeRef = useRef<{
    startX: number;
    startY: number;
    locked: 'horizontal' | 'vertical' | null;
    moved: boolean;
    thresholdHapticFired: boolean;
  }>({ startX: 0, startY: 0, locked: null, moved: false, thresholdHapticFired: false });
  const suppressClickUntilRef = useRef(0);

  const openTaskMenu = useCallback(
    (x: number, y: number) => {
      const today = getTodayISO();
      const tomorrow = addDaysISO(today, 1);
      const isTouchViewport = typeof window !== 'undefined' && window.innerWidth < 768;

      const items: ContextMenuItem[] = [
        {
          type: 'action',
          id: 'select',
          label: selected
            ? 'Deseleziona attività'
            : isTouchViewport
              ? 'Seleziona attività'
              : 'Seleziona attività (Ctrl+Click)',
          icon: selected ? (
            <CheckSquare className="h-3.5 w-3.5 text-[#DC4C3E]" />
          ) : (
            <Square className="h-3.5 w-3.5" />
          ),
          onSelect: () => toggleSelect(task.id),
        },
        ...(selectionCount > 1 && selected
          ? [
              {
                type: 'action' as const,
                id: 'bulk-complete',
                label: `Completa selezionate (${selectionCount})`,
                icon: <CheckCircle2 className="h-3.5 w-3.5 text-[#058527]" />,
                onSelect: () => {
                  const ids = Array.from(selectedIds);
                  void bulkCompleteTasks(ids).then((res) => {
                    clearSelection();
                    if (res.length > 0) {
                      showToast({
                        message: `${res.length} attività completate`,
                        onUndo: async () => {
                          for (const r of res) await undoToggleCompletion(r);
                        },
                      });
                    }
                  });
                },
              },
              {
                type: 'action' as const,
                id: 'bulk-delete',
                label: `Elimina selezionate (${selectionCount})`,
                icon: <Trash2 className="h-3.5 w-3.5" />,
                danger: true,
                onSelect: () => {
                  const ids = Array.from(selectedIds);
                  void bulkDeleteTasks(ids).then((deleted) => {
                    clearSelection();
                    if (deleted.length > 0) {
                      showToast({
                        message: `${deleted.length} attività eliminate`,
                        onUndo: () => restoreTasks(deleted),
                      });
                    }
                  });
                },
              },
              {
                type: 'action' as const,
                id: 'bulk-clear',
                label: 'Deseleziona tutto',
                icon: <Square className="h-3.5 w-3.5" />,
                onSelect: () => clearSelection(),
              },
              { type: 'divider' as const, id: 'div-bulk' },
            ]
          : []),
        {
          type: 'action',
          id: 'open',
          label: 'Apri dettagli',
          icon: <ExternalLink className="h-3.5 w-3.5" />,
          onSelect: () => onOpenDetail(task),
        },
        {
          type: 'action',
          id: 'pomodoro',
          label: 'Avvia Pomodoro',
          icon: <Timer className="h-3.5 w-3.5 text-[#DC4C3E]" />,
          onSelect: () => startForTask(task.id),
        },
      ];

      if (!isReadOnly) {
        items.push(
          {
            type: 'action',
            id: 'toggle',
            label: task.isCompleted ? 'Segna come da fare' : 'Completa attività',
            icon: <CheckCircle2 className="h-3.5 w-3.5 text-[#058527]" />,
            onSelect: () => onToggleComplete(task),
          },
          ...(onEditInline
            ? [
                {
                  type: 'action' as const,
                  id: 'edit',
                  label: 'Modifica',
                  icon: <Pencil className="h-3.5 w-3.5" />,
                  onSelect: () => onEditInline(task),
                },
              ]
            : []),
          { type: 'divider', id: 'div-1' },
          {
            type: 'row',
            id: 'due',
            label: 'Scadenza',
            actions: [
              {
                id: 'today',
                label: 'Oggi',
                active: task.dueDate === today,
                onSelect: () => void updateTask(task.id, { dueDate: today }),
              },
              {
                id: 'tomorrow',
                label: 'Domani',
                active: task.dueDate === tomorrow,
                onSelect: () => void updateTask(task.id, { dueDate: tomorrow }),
              },
              {
                id: 'none',
                label: 'Nessuna',
                active: task.dueDate === null,
                onSelect: () => void updateTask(task.id, { dueDate: null, dueTime: null }),
              },
            ],
          },
          {
            type: 'row',
            id: 'priority',
            label: 'Priorità',
            actions: ([1, 2, 3, 4] as Priority[]).map((p) => ({
              id: `p${p}`,
              label: `P${p}`,
              color: PRIORITY_CONFIG[p].color,
              active: task.priority === p,
              onSelect: () => void updateTask(task.id, { priority: p }),
            })),
          },
          ...(isCollaborative && projectMembers.length > 0
            ? [
                {
                  type: 'row' as const,
                  id: 'assign',
                  label: 'Assegna a',
                  actions: [
                    {
                      id: 'none',
                      label: 'Nessuno',
                      active: !task.assignedToUserId,
                      onSelect: () =>
                        void updateTask(task.id, {
                          assignedToUserId: null,
                          assignedToUsername: null,
                        }),
                    },
                    ...projectMembers.map((m) => ({
                      id: m.userId,
                      label: `@${m.username}`,
                      active: task.assignedToUserId === m.userId,
                      onSelect: () =>
                        void updateTask(task.id, {
                          assignedToUserId: m.userId,
                          assignedToUsername: m.username,
                        }),
                    })),
                  ],
                },
              ]
            : []),
          { type: 'divider', id: 'div-2' },
          {
            type: 'action',
            id: 'duplicate',
            label: 'Duplica attività',
            icon: <Copy className="h-3.5 w-3.5" />,
            onSelect: () => {
              void duplicateTask(task.id).then((copy) => {
                if (copy) showToast({ message: 'Attività duplicata' });
              });
            },
          },
          {
            type: 'action',
            id: 'delete',
            label: 'Elimina',
            icon: <Trash2 className="h-3.5 w-3.5" />,
            danger: true,
            onSelect: () => onDelete(task),
          }
        );
      }

      openContextMenu(x, y, items, task.title);
    },
    [
      clearSelection,
      isCollaborative,
      isReadOnly,
      onDelete,
      onEditInline,
      onOpenDetail,
      onToggleComplete,
      openContextMenu,
      projectMembers,
      selected,
      selectedIds,
      selectionCount,
      showToast,
      startForTask,
      task,
      toggleSelect,
    ]
  );

  const handleLongPressSelect = useCallback(
    () => toggleSelect(task.id),
    [task.id, toggleSelect]
  );
  const longPress = useLongPress(handleLongPressSelect, false, 450);

  const handleTouchStart = (e: React.TouchEvent) => {
    longPress.onTouchStart(e);
    if (isReadOnly || e.touches.length !== 1) return;
    const t = e.touches[0];
    swipeRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      locked: null,
      moved: false,
      thresholdHapticFired: false,
    };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    longPress.onTouchMove(e);
    if (isReadOnly || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - swipeRef.current.startX;
    const dy = t.clientY - swipeRef.current.startY;

    if (swipeRef.current.locked === null) {
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
        if (Math.abs(dx) > Math.abs(dy) * 1.2) {
          swipeRef.current.locked = 'horizontal';
          setIsSwiping(true);
        } else {
          swipeRef.current.locked = 'vertical';
        }
      }
    }

    if (swipeRef.current.locked === 'horizontal') {
      swipeRef.current.moved = true;
      const clamped = Math.max(-110, Math.min(110, dx));
      if (!swipeRef.current.thresholdHapticFired && Math.abs(clamped) >= 72) {
        swipeRef.current.thresholdHapticFired = true;
        triggerHaptic(10);
      } else if (swipeRef.current.thresholdHapticFired && Math.abs(clamped) < 60) {
        swipeRef.current.thresholdHapticFired = false;
      }
      setOffsetX(clamped);
    }
  };

  const finishSwipe = () => {
    longPress.onTouchEnd();
    const wasHorizontal = swipeRef.current.locked === 'horizontal';
    const currentOffset = offsetX;

    if (swipeRef.current.moved) {
      suppressClickUntilRef.current = Date.now() + 350;
    }

    setIsSwiping(false);
    setOffsetX(0);
    swipeRef.current.locked = null;
    swipeRef.current.moved = false;
    swipeRef.current.thresholdHapticFired = false;

    if (!wasHorizontal || isReadOnly) return;

    if (currentOffset >= 72) {
      onToggleComplete(task);
    } else if (currentOffset <= -72) {
      triggerHaptic(15);
      onDelete(task);
    }
  };

  return (
    <div
      className="relative overflow-hidden border-b border-[#F0F0F0] dark:border-[#2A2A2A]"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openTaskMenu(e.clientX, e.clientY);
      }}
    >
      {offsetX !== 0 && (
        <div
          className={`absolute inset-0 flex items-center px-4 text-xs font-semibold text-white ${
            offsetX > 0 ? 'justify-start bg-[#058527]' : 'justify-end bg-[#D1453B]'
          }`}
        >
          {offsetX > 0 ? (
            <span className="inline-flex items-center gap-1.5">
              <Check className="h-4 w-4" strokeWidth={2.5} />
              {task.isCompleted ? 'Ripristina' : 'Completa'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              Elimina
              <Trash2 className="h-4 w-4" />
            </span>
          )}
        </div>
      )}

      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={finishSwipe}
        onTouchCancel={finishSwipe}
        onClick={(e) => {
          if (Date.now() < suppressClickUntilRef.current || longPress.shouldSuppressClick()) return;
          if (e.ctrlKey || e.metaKey || selectionCount > 0) {
            e.preventDefault();
            e.stopPropagation();
            toggleSelect(task.id);
            return;
          }
          onOpenDetail(task);
        }}
        style={
          offsetX !== 0
            ? {
                transform: `translateX(${offsetX}px)`,
                transition: isSwiping ? 'none' : 'transform 200ms ease-out',
              }
            : {
                transition: isSwiping ? 'none' : 'transform 200ms ease-out',
              }
        }
        className={`group relative flex cursor-pointer touch-pan-y items-start gap-3 px-3 py-3.5 transition-colors sm:gap-2.5 sm:px-2 sm:py-2.5 ${
          selected
            ? 'bg-[#DC4C3E]/[0.08] ring-1 ring-inset ring-[#DC4C3E]/40 dark:bg-[#DC4C3E]/15'
            : 'hover:bg-[#FAFAFA] dark:hover:bg-[#252525]'
        } ${
          offsetX !== 0 ? 'bg-white dark:bg-[#1E1E1E]' : ''
        }`}
      >
        {draggableHandleProps && !isReadOnly && (
          <button
            type="button"
            {...draggableHandleProps}
            onClick={(e) => e.stopPropagation()}
            className="mt-0.5 -ml-1 hidden cursor-grab touch-none rounded p-0.5 text-[#AAAAAA] opacity-0 hover:text-[#666666] group-hover:opacity-100 sm:inline-flex dark:hover:text-[#CCCCCC]"
            aria-label="Trascina attività"
          >
            <GripVertical className="h-4 w-4" />
          </button>
        )}

        <div className="mt-0.5">
          <TaskCheckbox
            priority={task.priority}
            checked={task.isCompleted}
            disabled={isReadOnly}
            onToggle={() => onToggleComplete(task)}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div
            className={`text-[16px] leading-[23px] break-words sm:text-[14px] sm:leading-[20px] ${
              task.isCompleted
                ? 'text-[#888888] line-through dark:text-[#777777]'
                : 'text-[#202020] dark:text-[#EDEDED]'
            }`}
          >
            {task.title}
          </div>

          {task.description && (
            <p className="mt-0.5 line-clamp-1 text-[13px] text-[#666666] sm:text-xs dark:text-[#9A9A9A]">
              {task.description}
            </p>
          )}

          {(task.dueDate ||
            task.recurrence ||
            (subtaskStats && subtaskStats.total > 0) ||
            taskLabels.length > 0 ||
            (isCollaborative && (task.assignedToUsername || task.createdByUsername)) ||
            (showProjectBadge && project)) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              {subtaskStats && subtaskStats.total > 0 && (
                <span className="inline-flex items-center gap-1 text-[#777777] dark:text-[#999999]">
                  <ListTree className="h-3.5 w-3.5" />
                  {subtaskStats.completed}/{subtaskStats.total}
                </span>
              )}

              {task.dueDate && (
                <span className={`inline-flex items-center gap-1 font-medium ${dateToneClass}`}>
                  <Calendar className="h-3.5 w-3.5" />
                  {dateInfo.text}
                  {task.recurrence && (
                    <span title={formatRecurrenceItalian(task.recurrence)}>
                      <Repeat className="ml-0.5 h-3 w-3 opacity-80" />
                    </span>
                  )}
                </span>
              )}

              {!task.dueDate && task.recurrence && (
                <span className="inline-flex items-center gap-1 text-[#666666] dark:text-[#A0A0A0]">
                  <Repeat className="h-3 w-3" />
                  {formatRecurrenceItalian(task.recurrence)}
                </span>
              )}

              {taskLabels.map((lbl) => (
                <span
                  key={lbl.id}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium"
                  style={{
                    color: lbl.color,
                    backgroundColor: `${lbl.color}18`,
                  }}
                >
                  <Tag className="h-3 w-3" />
                  {lbl.name}
                </span>
              ))}

              {isCollaborative && task.assignedToUsername && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    currentUser?.id && task.assignedToUserId === currentUser.id
                      ? 'bg-[#DC4C3E]/15 text-[#DC4C3E] dark:text-[#FF8A80]'
                      : 'bg-[#246FE0]/12 text-[#246FE0] dark:text-[#6EA8FF]'
                  }`}
                  title={`Assegnata a @${task.assignedToUsername}`}
                >
                  <UserCheck className="h-3 w-3" />@{task.assignedToUsername}
                </span>
              )}

              {isCollaborative && task.createdByUsername && (
                <span className="text-[11px] text-[#888888] dark:text-[#999999]">
                  da @{task.createdByUsername}
                </span>
              )}

              {showProjectBadge && project && (
                <span className="ml-auto inline-flex items-center gap-1 text-xs text-[#666666] dark:text-[#A0A0A0]">
                  <span>{project.name}</span>
                  <Hash className="h-3 w-3" style={{ color: project.color }} />
                </span>
              )}
            </div>
          )}
        </div>

        {/* Azioni rapide desktop su hover (nascoste su mobile: si usa tap o swipe) */}
        {!isReadOnly && (
          <div className="hidden shrink-0 items-center gap-1 transition-opacity sm:flex sm:opacity-0 sm:group-hover:opacity-100">
            {onEditInline && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEditInline(task);
                }}
                className="rounded p-1.5 text-[#777777] hover:bg-[#EAEAEA] hover:text-[#202020] dark:text-[#999999] dark:hover:bg-[#333333] dark:hover:text-white"
                title="Modifica attività"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(task);
              }}
              className="rounded p-1.5 text-[#777777] hover:bg-red-50 hover:text-[#D1453B] dark:text-[#999999] dark:hover:bg-red-950/40 dark:hover:text-[#FF7A6E]"
              title="Elimina attività"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
