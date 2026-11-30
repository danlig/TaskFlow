import React, { useCallback, useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowRight,
  ArrowUpDown,
  Calendar,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Columns3,
  Copy,
  ExternalLink,
  Eye,
  Hash,
  Kanban,
  List,
  ListTree,
  LogOut,
  Plus,
  Repeat,
  Square,
  Star,
  Tag,
  Timer,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { useAuthSync } from '../context/AuthSyncContext';
import { useContextMenu, useLongPress, type ContextMenuItem } from '../context/ContextMenuContext';
import { usePomodoro } from '../context/PomodoroContext';
import { useTaskSelection } from '../context/TaskSelectionContext';
import { useToast } from '../context/ToastContext';
import {
  bulkCompleteTasks,
  bulkDeleteTasks,
  createSection,
  deleteSectionCascade,
  duplicateTask,
  moveTaskKanban,
  reorderTasks,
  restoreTasks,
  undoToggleCompletion,
  updateProject,
  updateSection,
  updateTask,
} from '../db/database';
import {
  isCollaborativeProject,
  PRIORITY_CONFIG,
  type KanbanStatus,
  type Label,
  type Priority,
  type Project,
  type Section,
  type Task,
} from '../types/todo';
import { copyTextToClipboard, formatTasksForClipboard } from '../utils/clipboard';
import { addDaysISO, formatDueDateLabel, getTodayISO, getWeekdayShort, parseISODate } from '../utils/dateUtils';
import { InlineTaskEditor, type TaskComposerValues } from './InlineTaskEditor';
import { TaskCheckbox } from './TaskCheckbox';
import { TaskItem } from './TaskItem';

interface ProjectViewProps {
  project: Project;
  tasks: Task[];
  projects: Project[];
  sections: Section[];
  labels: Label[];
  subtaskStatsByParent: Map<string, { total: number; completed: number }>;
  canShare?: boolean;
  onShareProject?: (project: Project) => void;
  onLeaveProject?: (project: Project) => void;
  onCreateTask: (values: TaskComposerValues) => Promise<void>;
  onUpdateTask: (id: string, values: TaskComposerValues) => Promise<void>;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onDeleteTask: (task: Task) => void;
}

type BoardGroupBy = 'section' | 'priority' | 'label' | 'weekday';

interface DynamicBoardColumn {
  colId: string;
  title: string;
  dotColor?: string;
  section?: Section;
  tasks: Task[];
  defaultSectionId?: string | null;
  defaultPriority?: Priority;
  defaultLabelIds?: string[];
  defaultDueDate?: string | null;
}

function getColumnId(sectionId: string | null): string {
  return sectionId === null ? 'col:none' : `col:${sectionId}`;
}

function parseColumnId(colId: string): string | null | undefined {
  if (colId === 'col:none') return null;
  if (colId.startsWith('col:')) return colId.slice(4);
  return undefined;
}

function getWorkflowColumnId(status: KanbanStatus): string {
  return `wf:${status}`;
}

function parseWorkflowColumnId(id: string): KanbanStatus | undefined {
  if (id === 'wf:todo') return 'todo';
  if (id === 'wf:in_progress') return 'in_progress';
  if (id === 'wf:done') return 'done';
  return undefined;
}

function resolveTaskWorkflowColumn(task: Task): KanbanStatus {
  if (task.isCompleted) return 'done';
  return task.kanbanStatus === 'in_progress' ? 'in_progress' : 'todo';
}

const WORKFLOW_COLUMNS: Array<{ status: KanbanStatus; title: string; dotColor: string }> = [
  { status: 'todo', title: 'Da fare', dotColor: '#808080' },
  { status: 'in_progress', title: 'In corso', dotColor: '#246FE0' },
  { status: 'done', title: 'Completato', dotColor: '#058527' },
];

function getWeekDaysFromToday(todayISO: string): string[] {
  const d = parseISODate(todayISO);
  const day = d.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = addDaysISO(todayISO, diffToMonday);
  return Array.from({ length: 7 }, (_, i) => addDaysISO(monday, i));
}

const PRIORITY_SORT_STORAGE_KEY = 'taskflow_priority_sort_v1';

function loadPrioritySortMap(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PRIORITY_SORT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const clean: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v === true) clean[k] = true;
    }
    return clean;
  } catch {
    return {};
  }
}

function savePrioritySortMap(map: Record<string, boolean>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PRIORITY_SORT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function sortTasksByPriority(list: Task[]): Task[] {
  return [...list].sort(
    (a, b) =>
      a.priority - b.priority ||
      (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
      a.order - b.order
  );
}

const SortableListTask: React.FC<{
  task: Task;
  project: Project;
  labels: Label[];
  subtaskStats?: { total: number; completed: number };
  readOnly?: boolean;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onEditInline: (task: Task) => void;
  onDelete: (task: Task) => void;
}> = ({
  task,
  project,
  labels,
  subtaskStats,
  readOnly = false,
  onToggleComplete,
  onOpenDetail,
  onEditInline,
  onDelete,
}) => {
  const { selectionCount } = useTaskSelection();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: readOnly || selectionCount > 0,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <TaskItem
        task={task}
        project={project}
        labels={labels}
        subtaskStats={subtaskStats}
        readOnly={readOnly}
        draggableHandleProps={readOnly ? undefined : { ...attributes, ...listeners }}
        onToggleComplete={onToggleComplete}
        onOpenDetail={onOpenDetail}
        onEditInline={onEditInline}
        onDelete={onDelete}
      />
    </div>
  );
};

const BoardCard: React.FC<{
  task: Task;
  project?: Project;
  labels: Label[];
  subtaskStats?: { total: number; completed: number };
  readOnly?: boolean;
  showWorkflowActions?: boolean;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onDeleteTask?: (task: Task) => void;
  isOverlay?: boolean;
}> = ({
  task,
  project,
  labels,
  subtaskStats,
  readOnly = false,
  showWorkflowActions = false,
  onToggleComplete,
  onOpenDetail,
  onDeleteTask,
  isOverlay,
}) => {
  const { user: currentUser } = useAuthSync();
  const { openContextMenu } = useContextMenu();
  const { startForTask } = usePomodoro();
  const { isSelected, toggleSelect, handleItemClick, selectedIds, selectionCount, clearSelection } = useTaskSelection();
  const { showToast } = useToast();
  const selected = !isOverlay && isSelected(task.id);
  const isCollaborative = isCollaborativeProject(project);
  const projectMembers = project?.members ?? [];

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: readOnly || selectionCount > 0,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging && !isOverlay ? 0.35 : 1,
  };

  const currentCol = resolveTaskWorkflowColumn(task);

  const openCardMenu = useCallback(
    (x: number, y: number) => {
      const items: ContextMenuItem[] = [
        {
          type: 'action',
          id: 'select',
          label: selected
            ? 'Deseleziona attività'
            : typeof window !== 'undefined' && window.innerWidth < 768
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

      if (!readOnly) {
        if (showWorkflowActions) {
          items.push(
            { type: 'divider', id: 'div-move' },
            {
              type: 'row',
              id: 'move-col',
              label: 'Stato Workflow',
              actions: WORKFLOW_COLUMNS.map((c) => ({
                id: c.status,
                label: c.title,
                active: currentCol === c.status,
                onSelect: () => void moveTaskKanban(task.id, c.status),
              })),
            }
          );
        }

        if (isCollaborative && projectMembers.length > 0) {
          items.push(
            { type: 'divider', id: 'div-assign' },
            {
              type: 'row',
              id: 'assign-card',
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
            }
          );
        }

        items.push(
          { type: 'divider', id: 'div-actions' },
          {
            type: 'action',
            id: 'dup',
            label: 'Duplica attività',
            icon: <Copy className="h-3.5 w-3.5" />,
            onSelect: () => {
              void duplicateTask(task.id).then((c) => {
                if (c) showToast({ message: 'Attività duplicata' });
              });
            },
          }
        );

        if (onDeleteTask) {
          items.push({
            type: 'action',
            id: 'delete',
            label: 'Elimina',
            icon: <Trash2 className="h-3.5 w-3.5" />,
            danger: true,
            onSelect: () => onDeleteTask(task),
          });
        }
      }

      openContextMenu(x, y, items, task.title);
    },
    [
      clearSelection,
      currentCol,
      isCollaborative,
      onDeleteTask,
      onOpenDetail,
      openContextMenu,
      projectMembers,
      readOnly,
      selected,
      selectedIds,
      selectionCount,
      showToast,
      showWorkflowActions,
      startForTask,
      task,
      toggleSelect,
    ]
  );

  const handleLongPressSelect = useCallback(
    () => toggleSelect(task.id),
    [task.id, toggleSelect]
  );
  const longPress = useLongPress(handleLongPressSelect, Boolean(isOverlay), 450);

  const dateInfo = formatDueDateLabel(task.dueDate, task.dueTime);
  const taskLabels = labels.filter((l) => task.labelIds.includes(l.id));

  return (
    <div
      ref={setNodeRef}
      data-task-id={isOverlay ? undefined : task.id}
      style={style}
      {...(readOnly ? {} : attributes)}
      {...(readOnly ? {} : listeners)}
      onTouchStart={longPress.onTouchStart}
      onTouchMove={longPress.onTouchMove}
      onTouchEnd={longPress.onTouchEnd}
      onTouchCancel={longPress.onTouchCancel}
      onMouseDown={(e) => {
        if (e.shiftKey) {
          e.preventDefault();
          return;
        }
        if (!readOnly) listeners?.onMouseDown?.(e);
      }}
      onContextMenu={(e) => {
        if (isOverlay) return;
        e.preventDefault();
        e.stopPropagation();
        openCardMenu(e.clientX, e.clientY);
      }}
      onClick={(e) => {
        if (longPress.shouldSuppressClick()) return;
        if (handleItemClick(e, task.id)) return;
        onOpenDetail(task);
      }}
      className={`${readOnly ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'} rounded-xl border bg-white p-3 shadow-xs transition-shadow hover:shadow-md dark:bg-[#262626] ${
        selected
          ? 'border-[#DC4C3E] ring-2 ring-[#DC4C3E]/30'
          : 'border-[#E6E6E6] dark:border-[#353535]'
      } ${
        isOverlay ? 'rotate-1 shadow-xl ring-2 ring-[#DC4C3E]/40' : ''
      }`}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5">
          <TaskCheckbox
            priority={task.priority}
            checked={task.isCompleted}
            size="sm"
            disabled={readOnly}
            onToggle={() => onToggleComplete(task)}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div
            className={`text-sm font-medium leading-snug break-words ${
              task.isCompleted
                ? 'text-[#888888] line-through dark:text-[#777777]'
                : 'text-[#202020] dark:text-[#EDEDED]'
            }`}
          >
            {task.title}
          </div>
          {task.description && (
            <p className="mt-1 line-clamp-2 text-xs text-[#777777] dark:text-[#999999]">
              {task.description}
            </p>
          )}
        </div>
      </div>

      {(task.dueDate ||
        task.priority < 4 ||
        (subtaskStats && subtaskStats.total > 0) ||
        taskLabels.length > 0 ||
        (isCollaborative && (task.assignedToUsername || task.createdByUsername))) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          {task.dueDate && (
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${
                dateInfo.tone === 'overdue' && !task.isCompleted
                  ? 'bg-red-50 text-[#D1453B] dark:bg-red-950/30'
                  : dateInfo.tone === 'today' && !task.isCompleted
                    ? 'bg-green-50 text-[#058527] dark:bg-green-950/30 dark:text-[#4BB543]'
                    : 'bg-[#F5F5F5] text-[#666666] dark:bg-[#333333] dark:text-[#AAAAAA]'
              }`}
            >
              <Calendar className="h-3 w-3" />
              {dateInfo.text}
              {task.recurrence && <Repeat className="h-2.5 w-2.5" />}
            </span>
          )}

          {task.priority < 4 && (
            <span
              className="rounded px-1.5 py-0.5 font-semibold"
              style={{
                color: PRIORITY_CONFIG[task.priority].color,
                backgroundColor: PRIORITY_CONFIG[task.priority].bgTint,
              }}
            >
              {PRIORITY_CONFIG[task.priority].shortLabel}
            </span>
          )}

          {subtaskStats && subtaskStats.total > 0 && (
            <span className="inline-flex items-center gap-1 text-[#777777]">
              <ListTree className="h-3 w-3" />
              {subtaskStats.completed}/{subtaskStats.total}
            </span>
          )}

          {taskLabels.map((lbl) => (
            <span
              key={lbl.id}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5"
              style={{ color: lbl.color, backgroundColor: `${lbl.color}18` }}
            >
              <Tag className="h-2.5 w-2.5" />
              {lbl.name}
            </span>
          ))}

          {isCollaborative && task.assignedToUsername && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium ${
                currentUser?.id && task.assignedToUserId === currentUser.id
                  ? 'bg-[#DC4C3E]/15 text-[#DC4C3E] dark:text-[#FF8A80]'
                  : 'bg-[#246FE0]/12 text-[#246FE0] dark:text-[#6EA8FF]'
              }`}
              title={`Assegnata a @${task.assignedToUsername}`}
            >
              <UserCheck className="h-2.5 w-2.5" />@{task.assignedToUsername}
            </span>
          )}

          {isCollaborative && task.createdByUsername && (
            <span className="text-[10px] text-[#888888] dark:text-[#999999]">
              da @{task.createdByUsername}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

const DroppableSectionBox: React.FC<{
  id: string;
  children: React.ReactNode;
  className?: string;
}> = ({ id, children, className }) => {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={`${className ?? ''} ${isOver ? 'ring-2 ring-[#DC4C3E]/30 rounded-xl' : ''}`}
    >
      {children}
    </div>
  );
};

export const ProjectView: React.FC<ProjectViewProps> = ({
  project,
  tasks,
  projects,
  sections,
  labels,
  subtaskStatsByParent,
  canShare = false,
  onShareProject,
  onLeaveProject,
  onCreateTask,
  onUpdateTask,
  onToggleComplete,
  onOpenDetail,
  onDeleteTask,
}) => {
  const { user: currentUser, realtimeConnected, activeRoomUsers } = useAuthSync();
  const { openContextMenu } = useContextMenu();
  const { showToast } = useToast();
  const isShared = Boolean(project.shareRole && project.shareRole !== 'owner');
  const isCollaborative = isCollaborativeProject(project);
  const projectMembers = project.members ?? [];
  const isReadOnly = project.shareRole === 'viewer';

  const [assigneeFilter, setAssigneeFilter] = useState<'all' | 'me' | 'unassigned' | string>('all');
  const [boardGroupBy, setBoardGroupBy] = useState<BoardGroupBy>('section');
  const [prioritySortMap, setPrioritySortMap] = useState<Record<string, boolean>>(() =>
    loadPrioritySortMap()
  );

  const setPrioritySortFlag = useCallback((sortKey: string, enabled: boolean) => {
    setPrioritySortMap((prev) => {
      const next = { ...prev };
      if (enabled) {
        next[sortKey] = true;
      } else {
        delete next[sortKey];
      }
      savePrioritySortMap(next);
      return next;
    });
  }, []);

  const listSortKey = useCallback(
    (sectionId: string | null) => `${project.id}:list:${sectionId ?? 'none'}`,
    [project.id]
  );
  const workflowSortKey = useCallback(
    (status: KanbanStatus) => `${project.id}:workflow:${status}`,
    [project.id]
  );
  const boardSortKey = useCallback(
    (colId: string) => `${project.id}:board:${boardGroupBy}:${colId}`,
    [boardGroupBy, project.id]
  );
  const [addingSection, setAddingSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');
  const [addingInSection, setAddingInSection] = useState<string | null | undefined>(undefined);
  const [addingWorkflowCol, setAddingWorkflowCol] = useState<KanbanStatus | null>(null);
  const [addingBoardColId, setAddingBoardColId] = useState<string | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    })
  );

  const projectSections = useMemo(
    () =>
      sections
        .filter((s) => s.projectId === project.id)
        .sort((a, b) => a.order - b.order),
    [sections, project.id]
  );

  React.useEffect(() => {
    setAssigneeFilter('all');
  }, [project.id]);

  const allTopProjectTasks = useMemo(() => {
    const base = tasks.filter((t) => t.parentId === null && t.projectId === project.id);
    if (!isCollaborative || assigneeFilter === 'all') return base;
    if (assigneeFilter === 'me') {
      return currentUser?.id ? base.filter((t) => t.assignedToUserId === currentUser.id) : [];
    }
    if (assigneeFilter === 'unassigned') {
      return base.filter((t) => !t.assignedToUserId);
    }
    return base.filter((t) => t.assignedToUserId === assigneeFilter);
  }, [assigneeFilter, currentUser?.id, isCollaborative, project.id, tasks]);

  const activeProjectTasks = useMemo(
    () =>
      allTopProjectTasks
        .filter((t) => !t.isCompleted)
        .sort((a, b) => a.order - b.order),
    [allTopProjectTasks]
  );

  const completedProjectTasks = useMemo(
    () =>
      allTopProjectTasks
        .filter((t) => t.isCompleted)
        .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)),
    [allTopProjectTasks]
  );

  const tasksBySection = useMemo(() => {
    const map = new Map<string | null, Task[]>();
    map.set(null, []);
    for (const s of projectSections) map.set(s.id, []);

    for (const t of activeProjectTasks) {
      const key = t.sectionId && map.has(t.sectionId) ? t.sectionId : null;
      map.get(key)!.push(t);
    }
    for (const [secId, list] of map.entries()) {
      if (prioritySortMap[listSortKey(secId)]) {
        map.set(secId, sortTasksByPriority(list));
      }
    }
    return map;
  }, [activeProjectTasks, listSortKey, prioritySortMap, projectSections]);

  const tasksByWorkflowCol = useMemo(() => {
    const map: Record<KanbanStatus, Task[]> = {
      todo: [],
      in_progress: [],
      done: [],
    };
    for (const t of allTopProjectTasks) {
      map[resolveTaskWorkflowColumn(t)].push(t);
    }
    map.todo = prioritySortMap[workflowSortKey('todo')]
      ? sortTasksByPriority(map.todo)
      : map.todo.sort((a, b) => a.order - b.order);
    map.in_progress = prioritySortMap[workflowSortKey('in_progress')]
      ? sortTasksByPriority(map.in_progress)
      : map.in_progress.sort((a, b) => a.order - b.order);
    if (prioritySortMap[workflowSortKey('done')]) {
      map.done.sort(
        (a, b) =>
          a.priority - b.priority ||
          (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
          (b.completedAt ?? 0) - (a.completedAt ?? 0)
      );
    } else {
      map.done.sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
    }
    return map;
  }, [allTopProjectTasks, prioritySortMap, workflowSortKey]);

  const todayISO = getTodayISO();
  const weekDays = useMemo(() => getWeekDaysFromToday(todayISO), [todayISO]);

  // Dynamic Board View columns (grouped by user-chosen attribute)
  const dynamicBoardColumns: DynamicBoardColumn[] = useMemo(() => {
    let cols: DynamicBoardColumn[];
    if (boardGroupBy === 'priority') {
      cols = ([1, 2, 3, 4] as Priority[]).map((p) => ({
        colId: `prio:${p}`,
        title: PRIORITY_CONFIG[p].label,
        dotColor: PRIORITY_CONFIG[p].color,
        tasks: activeProjectTasks.filter((t) => t.priority === p),
        defaultPriority: p,
      }));
    } else if (boardGroupBy === 'label') {
      cols = [
        {
          colId: 'lbl:none',
          title: 'Senza etichetta',
          dotColor: '#808080',
          tasks: activeProjectTasks.filter((t) => t.labelIds.length === 0),
          defaultLabelIds: [],
        },
        ...labels.map((l) => ({
          colId: `lbl:${l.id}`,
          title: `@${l.name}`,
          dotColor: l.color,
          tasks: activeProjectTasks.filter((t) => t.labelIds.includes(l.id)),
          defaultLabelIds: [l.id],
        })),
      ];
    } else if (boardGroupBy === 'weekday') {
      const weekSet = new Set(weekDays);
      cols = [
        {
          colId: 'day:none',
          title: 'Senza data / Altro',
          dotColor: '#808080',
          tasks: activeProjectTasks.filter((t) => !t.dueDate || !weekSet.has(t.dueDate)),
          defaultDueDate: null,
        },
        ...weekDays.map((iso) => {
          const d = parseISODate(iso);
          return {
            colId: `day:${iso}`,
            title: `${getWeekdayShort(iso)} ${d.getDate()}`,
            dotColor: iso === todayISO ? '#DC4C3E' : '#246FE0',
            tasks: activeProjectTasks.filter((t) => t.dueDate === iso),
            defaultDueDate: iso,
          };
        }),
      ];
    } else {
      // Default: 'section'
      cols = [
        {
          colId: 'col:none',
          title: projectSections.length > 0 ? 'Senza sezione' : 'Attività',
          section: undefined,
          tasks: tasksBySection.get(null) ?? [],
          defaultSectionId: null,
        },
        ...projectSections.map((s) => ({
          colId: getColumnId(s.id),
          title: s.name,
          section: s,
          tasks: tasksBySection.get(s.id) ?? [],
          defaultSectionId: s.id,
        })),
      ];
    }

    return cols.map((col) =>
      prioritySortMap[boardSortKey(col.colId)]
        ? { ...col, tasks: sortTasksByPriority(col.tasks) }
        : col
    );
  }, [
    activeProjectTasks,
    boardGroupBy,
    boardSortKey,
    labels,
    prioritySortMap,
    projectSections,
    tasksBySection,
    todayISO,
    weekDays,
  ]);

  const activeDragTask = activeDragId
    ? allTopProjectTasks.find((t) => t.id === activeDragId) ?? null
    : null;

  const handleDragStart = (event: DragStartEvent) => {
    if (isReadOnly) return;
    setActiveDragId(String(event.active.id));
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveDragId(null);
    if (isReadOnly) return;
    const { active, over } = event;
    if (!over) return;

    const activeId = String(active.id);
    const overId = String(over.id);
    if (activeId === overId) return;

    // 1. WORKFLOW MODE (3 fixed status columns: Da fare -> In corso -> Completato)
    if (project.viewMode === 'workflow') {
      const activeTask = allTopProjectTasks.find((t) => t.id === activeId);
      if (!activeTask) return;

      const sourceCol = resolveTaskWorkflowColumn(activeTask);
      let targetCol: KanbanStatus | undefined = parseWorkflowColumnId(overId);
      let overTask: Task | undefined;

      if (!targetCol) {
        overTask = allTopProjectTasks.find((t) => t.id === overId);
        if (!overTask) return;
        targetCol = resolveTaskWorkflowColumn(overTask);
      }

      if (sourceCol === targetCol) {
        const list = [...tasksByWorkflowCol[sourceCol]];
        const oldIdx = list.findIndex((t) => t.id === activeId);
        const newIdx = overTask ? list.findIndex((t) => t.id === overId) : list.length - 1;
        if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return;

        const wfKey = workflowSortKey(sourceCol);
        if (prioritySortMap[wfKey]) {
          setPrioritySortFlag(wfKey, false);
          showToast({ message: 'Ordinamento automatico per priorità disattivato' });
        }

        const reordered = arrayMove(list, oldIdx, newIdx);
        await reorderTasks(reordered.map((t, idx) => ({ id: t.id, order: idx })));
      } else {
        const targetList = tasksByWorkflowCol[targetCol].filter((t) => t.id !== activeId);
        const insertIdx = overTask
          ? Math.max(
              0,
              targetList.findIndex((t) => t.id === overId)
            )
          : targetList.length;

        await moveTaskKanban(activeId, targetCol, insertIdx);
        const updatedTarget = [...targetList];
        updatedTarget.splice(insertIdx, 0, activeTask);
        await reorderTasks(updatedTarget.map((t, idx) => ({ id: t.id, order: idx })));
      }
      return;
    }

    // 2. BOARD VIEW (Dynamic columns grouped by attribute: section / priority / label / weekday)
    if (project.viewMode === 'board') {
      const activeTask = activeProjectTasks.find((t) => t.id === activeId);
      if (!activeTask) return;

      let targetCol = dynamicBoardColumns.find((c) => c.colId === overId);
      let overTask: Task | undefined;
      if (!targetCol) {
        overTask = activeProjectTasks.find((t) => t.id === overId);
        if (!overTask) return;
        targetCol = dynamicBoardColumns.find((c) => c.tasks.some((t) => t.id === overTask!.id));
      }
      if (!targetCol) return;

      const sourceCol = dynamicBoardColumns.find((c) => c.tasks.some((t) => t.id === activeId));
      if (!sourceCol) return;

      if (sourceCol.colId === targetCol.colId) {
        const list = [...sourceCol.tasks];
        const oldIdx = list.findIndex((t) => t.id === activeId);
        const newIdx = overTask ? list.findIndex((t) => t.id === overId) : list.length - 1;
        if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return;

        const bKey = boardSortKey(sourceCol.colId);
        if (prioritySortMap[bKey]) {
          setPrioritySortFlag(bKey, false);
          showToast({ message: 'Ordinamento automatico per priorità disattivato' });
        }

        const reordered = arrayMove(list, oldIdx, newIdx);
        await reorderTasks(reordered.map((t, idx) => ({ id: t.id, order: idx })));
      } else {
        if (boardGroupBy === 'section') {
          const targetSecId = targetCol.defaultSectionId ?? null;
          const targetList = targetCol.tasks.filter((t) => t.id !== activeId);
          const insertIdx = overTask
            ? Math.max(
                0,
                targetList.findIndex((t) => t.id === overId)
              )
            : targetList.length;
          targetList.splice(insertIdx, 0, { ...activeTask, sectionId: targetSecId });
          await reorderTasks(
            targetList.map((t, idx) => ({ id: t.id, order: idx, sectionId: targetSecId }))
          );
        } else if (boardGroupBy === 'priority' && targetCol.defaultPriority) {
          await updateTask(activeId, { priority: targetCol.defaultPriority });
        } else if (boardGroupBy === 'label') {
          if (targetCol.colId === 'lbl:none') {
            await updateTask(activeId, { labelIds: [] });
          } else if (targetCol.colId.startsWith('lbl:')) {
            const targetLblId = targetCol.colId.slice(4);
            const sourceLblId = sourceCol.colId.startsWith('lbl:') && sourceCol.colId !== 'lbl:none'
              ? sourceCol.colId.slice(4)
              : null;
            const nextLabels = Array.from(
              new Set([
                ...activeTask.labelIds.filter((id) => id !== sourceLblId),
                targetLblId,
              ])
            );
            await updateTask(activeId, { labelIds: nextLabels });
          }
        } else if (boardGroupBy === 'weekday') {
          await updateTask(activeId, { dueDate: targetCol.defaultDueDate ?? null });
        }
      }
      return;
    }

    // 3. LIST MODE (section drag-and-drop)
    const activeTask = activeProjectTasks.find((t) => t.id === activeId);
    if (!activeTask) return;

    const sourceSecId =
      activeTask.sectionId && tasksBySection.has(activeTask.sectionId)
        ? activeTask.sectionId
        : null;

    let targetSecId: string | null | undefined = parseColumnId(overId);
    let overTask: Task | undefined;

    if (targetSecId === undefined) {
      overTask = activeProjectTasks.find((t) => t.id === overId);
      if (!overTask) return;
      targetSecId =
        overTask.sectionId && tasksBySection.has(overTask.sectionId)
          ? overTask.sectionId
          : null;
    }

    if (sourceSecId === targetSecId) {
      const list = [...(tasksBySection.get(sourceSecId) ?? [])];
      const oldIdx = list.findIndex((t) => t.id === activeId);
      const newIdx = overTask ? list.findIndex((t) => t.id === overId) : list.length - 1;
      if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return;

      const lKey = listSortKey(sourceSecId);
      if (prioritySortMap[lKey]) {
        setPrioritySortFlag(lKey, false);
        showToast({ message: 'Ordinamento automatico per priorità disattivato' });
      }

      const reordered = arrayMove(list, oldIdx, newIdx);
      await reorderTasks(
        reordered.map((t, index) => ({ id: t.id, order: index, sectionId: sourceSecId }))
      );
    } else {
      const sourceList = (tasksBySection.get(sourceSecId) ?? []).filter((t) => t.id !== activeId);
      const targetList = [...(tasksBySection.get(targetSecId) ?? [])];
      const insertIdx = overTask
        ? Math.max(
            0,
            targetList.findIndex((t) => t.id === overId)
          )
        : targetList.length;

      targetList.splice(insertIdx, 0, { ...activeTask, sectionId: targetSecId });

      const updates = [
        ...sourceList.map((t, idx) => ({ id: t.id, order: idx, sectionId: sourceSecId })),
        ...targetList.map((t, idx) => ({ id: t.id, order: idx, sectionId: targetSecId })),
      ];
      await reorderTasks(updates);
    }
  };

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSectionName.trim()) return;
    await createSection(project.id, newSectionName.trim());
    setNewSectionName('');
    setAddingSection(false);
  };

  const listColumns: Array<{ id: string | null; title: string; section?: Section }> = [
    { id: null, title: projectSections.length > 0 ? 'Senza sezione' : 'Attività' },
    ...projectSections.map((s) => ({ id: s.id, title: s.name, section: s })),
  ];

  const handleCopyGroupTasks = async (groupTitle: string, groupTasks: Task[]) => {
    const text = formatTasksForClipboard(groupTitle, groupTasks);
    const ok = await copyTextToClipboard(text);
    showToast({
      message: ok
        ? `Copiate ${groupTasks.length} attività da "${groupTitle}" negli appunti`
        : 'Impossibile copiare negli appunti',
    });
  };

  const handleSortGroupByPriority = async (
    sortKey: string,
    groupTasks: Task[],
    groupLabel: string,
    isWorkflowDone = false
  ) => {
    if (isReadOnly) return;
    const isActive = Boolean(prioritySortMap[sortKey]);
    if (isActive) {
      setPrioritySortFlag(sortKey, false);
      showToast({
        message: isWorkflowDone
          ? `"${groupLabel}" ordinata per data di completamento`
          : `Ordinamento automatico per priorità disattivato su "${groupLabel}"`,
      });
      return;
    }

    setPrioritySortFlag(sortKey, true);
    if (!isWorkflowDone && groupTasks.length >= 2) {
      const sorted = sortTasksByPriority(groupTasks);
      await reorderTasks(sorted.map((t, idx) => ({ id: t.id, order: idx })));
    }
    showToast({ message: `"${groupLabel}" ordinata per priorità (P1 → P4) · Fisso` });
  };

  const openSectionMenu = (
    col: { id: string | null; title: string; section?: Section },
    colTasks: Task[],
    x: number,
    y: number
  ) => {
    const items: ContextMenuItem[] = [
      {
        type: 'action',
        id: 'copy-sec',
        label: 'Copia lista attività',
        icon: <ClipboardCopy className="h-3.5 w-3.5 text-[#246FE0]" />,
        onSelect: () => void handleCopyGroupTasks(col.title, colTasks),
      },
    ];

    if (!isReadOnly) {
      const sKey = listSortKey(col.id);
      const isSortActive = Boolean(prioritySortMap[sKey]);
      items.push(
        {
          type: 'action',
          id: 'sort-sec-prio',
          label: isSortActive
            ? 'Disattiva ordina per priorità (fisso)'
            : 'Ordina per priorità (fisso P1 → P4)',
          icon: <ArrowUpDown className={`h-3.5 w-3.5 ${isSortActive ? 'text-[#DC4C3E]' : ''}`} />,
          onSelect: () => void handleSortGroupByPriority(sKey, colTasks, col.title),
        },
        {
          type: 'action',
          id: 'add-in-sec',
          label: 'Aggiungi attività qui',
          icon: <Plus className="h-3.5 w-3.5 text-[#DC4C3E]" />,
          onSelect: () => setAddingInSection(col.id),
        }
      );

      if (col.section) {
        const sec = col.section;
        items.push(
          {
            type: 'action',
            id: 'toggle-col',
            label: sec.collapsed ? 'Espandi sezione' : 'Comprimi sezione',
            icon: <ArrowRight className="h-3.5 w-3.5" />,
            onSelect: () => void updateSection(sec.id, { collapsed: !sec.collapsed }),
          },
          { type: 'divider', id: 'div-sec' },
          {
            type: 'action',
            id: 'del-sec',
            label: 'Elimina sezione',
            icon: <Trash2 className="h-3.5 w-3.5" />,
            danger: true,
            onSelect: () => void deleteSectionCascade(sec.id),
          }
        );
      }
    }

    openContextMenu(x, y, items, col.title);
  };

  const handleCompleteAllInProgress = async () => {
    if (isReadOnly) return;
    const targets = tasksByWorkflowCol.in_progress;
    if (targets.length === 0) return;
    const results = await bulkCompleteTasks(targets.map((t) => t.id));
    if (results.length > 0) {
      showToast({
        message: `${results.length} attività completate da "In corso"`,
        onUndo: async () => {
          for (const res of results) {
            await undoToggleCompletion(res);
          }
        },
      });
    }
  };

  const openWorkflowColumnMenu = (
    col: { status: KanbanStatus; title: string },
    colTasks: Task[],
    x: number,
    y: number
  ) => {
    const items: ContextMenuItem[] = [
      {
        type: 'action',
        id: 'copy-wf',
        label: 'Copia lista attività',
        icon: <ClipboardCopy className="h-3.5 w-3.5 text-[#246FE0]" />,
        onSelect: () => void handleCopyGroupTasks(col.title, colTasks),
      },
    ];

    if (!isReadOnly) {
      if (col.status === 'in_progress' && colTasks.length > 0) {
        items.push({
          type: 'action',
          id: 'complete-all-wf',
          label: `Completa tutte (${colTasks.length})`,
          icon: <CheckCheck className="h-3.5 w-3.5 text-[#058527]" />,
          onSelect: () => void handleCompleteAllInProgress(),
        });
      }
      const wfKey = workflowSortKey(col.status);
      const isWfSortActive = Boolean(prioritySortMap[wfKey]);
      items.push({
        type: 'action',
        id: 'sort-wf-prio',
        label: isWfSortActive
          ? col.status === 'done'
            ? 'Ordina per completamento'
            : 'Disattiva ordina per priorità (fisso)'
          : 'Ordina per priorità (fisso P1 → P4)',
        icon: <ArrowUpDown className={`h-3.5 w-3.5 ${isWfSortActive ? 'text-[#DC4C3E]' : ''}`} />,
        onSelect: () =>
          void handleSortGroupByPriority(wfKey, colTasks, col.title, col.status === 'done'),
      });
      if (col.status !== 'done') {
        items.push({
          type: 'action',
          id: 'add-wf',
          label: 'Aggiungi attività qui',
          icon: <Plus className="h-3.5 w-3.5 text-[#DC4C3E]" />,
          onSelect: () => setAddingWorkflowCol(col.status),
        });
      }
    }

    openContextMenu(x, y, items, col.title);
  };

  const openBoardColumnMenu = (col: DynamicBoardColumn, x: number, y: number) => {
    const items: ContextMenuItem[] = [
      {
        type: 'action',
        id: 'copy-board',
        label: 'Copia lista attività',
        icon: <ClipboardCopy className="h-3.5 w-3.5 text-[#246FE0]" />,
        onSelect: () => void handleCopyGroupTasks(col.title, col.tasks),
      },
    ];

    if (!isReadOnly) {
      const bKey = boardSortKey(col.colId);
      const isBoardSortActive = Boolean(prioritySortMap[bKey]);
      items.push(
        {
          type: 'action',
          id: 'sort-board-prio',
          label: isBoardSortActive
            ? 'Disattiva ordina per priorità (fisso)'
            : 'Ordina per priorità (fisso P1 → P4)',
          icon: <ArrowUpDown className={`h-3.5 w-3.5 ${isBoardSortActive ? 'text-[#DC4C3E]' : ''}`} />,
          onSelect: () => void handleSortGroupByPriority(bKey, col.tasks, col.title),
        },
        {
          type: 'action',
          id: 'add-board',
          label: 'Aggiungi attività qui',
          icon: <Plus className="h-3.5 w-3.5 text-[#DC4C3E]" />,
          onSelect: () => setAddingBoardColId(col.colId),
        }
      );
      if (col.section) {
        const sec = col.section;
        items.push(
          { type: 'divider', id: 'div-board-sec' },
          {
            type: 'action',
            id: 'del-board-sec',
            label: 'Elimina sezione',
            icon: <Trash2 className="h-3.5 w-3.5" />,
            danger: true,
            onSelect: () => void deleteSectionCascade(sec.id),
          }
        );
      }
    }

    openContextMenu(x, y, items, col.title);
  };

  const completedFooter = completedProjectTasks.length > 0 && (
    <div className="border-t border-[#EEEEEE] pt-4 dark:border-[#2F2F2F]">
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
        <span>Attività completate ({completedProjectTasks.length})</span>
      </button>

      {showCompleted && (
        <div className="mt-2">
          {completedProjectTasks.map((task) => (
            <TaskItem
              key={task.id}
              task={task}
              project={project}
              labels={labels}
              readOnly={isReadOnly}
              subtaskStats={subtaskStatsByParent.get(task.id)}
              onToggleComplete={onToggleComplete}
              onOpenDetail={onOpenDetail}
              onDelete={onDeleteTask}
            />
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      {/* Header progetto */}
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 pt-3 pb-3 sm:px-8 sm:pt-6 sm:pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          {project.emoji ? (
            <span className="hidden text-2xl md:inline-block">{project.emoji}</span>
          ) : (
            <Hash className="hidden h-6 w-6 md:block" style={{ color: project.color }} />
          )}
          <h1 className="hidden text-2xl font-bold tracking-tight md:block">{project.name}</h1>
          {!isShared ? (
            <button
              type="button"
              onClick={() => updateProject(project.id, { isFavorite: !project.isFavorite })}
              className="inline-flex items-center gap-1.5 rounded-lg p-2 text-xs font-medium text-[#666666] hover:bg-[#F2F2F2] md:p-1.5 dark:text-[#AAAAAA] dark:hover:bg-[#2C2C2C]"
              title={project.isFavorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
            >
              <Star
                className={`h-4 w-4 ${
                  project.isFavorite ? 'fill-[#EB8909] text-[#EB8909]' : ''
                }`}
              />
              <span className="md:hidden">
                {project.isFavorite ? 'Nei preferiti' : 'Preferito'}
              </span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#246FE0]/10 px-2.5 py-1 text-[11px] font-medium text-[#246FE0] dark:text-[#6EA8FF]">
              {isReadOnly ? <Eye className="h-3 w-3" /> : <Users className="h-3 w-3" />}
              @{project.ownerUsername} · {isReadOnly ? 'Sola lettura' : 'Editor'}
            </span>
          )}
          {isCollaborative && realtimeConnected && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-[#058527]/10 px-2 py-0.5 text-[11px] font-semibold text-[#058527] dark:bg-[#058527]/20 dark:text-[#4BB543]"
              title={
                activeRoomUsers.length > 0
                  ? `In linea: ${activeRoomUsers.map((u) => `@${u.username}`).join(', ')}`
                  : 'Sincronizzazione istantanea attiva'
              }
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#058527] dark:bg-[#4BB543]" />
              {activeRoomUsers.length > 1 ? `Live · ${activeRoomUsers.length} online` : 'Live'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isCollaborative && projectMembers.length > 0 && (
            <div className="inline-flex items-center gap-1 rounded-lg border border-[#E5E5E5] bg-white px-2 py-1 text-xs dark:border-[#333333] dark:bg-[#262626]">
              <UserCheck className="h-3.5 w-3.5 text-[#246FE0]" />
              <select
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
                aria-label="Filtra per assegnatario"
                className="bg-transparent text-xs font-medium text-[#202020] outline-none dark:bg-[#262626] dark:text-[#EDEDED]"
              >
                <option value="all">Tutti</option>
                {currentUser && <option value="me">Assegnate a me</option>}
                <option value="unassigned">Non assegnate</option>
                {projectMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    @{m.username}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!isShared && canShare && !project.isInbox && onShareProject && (
            <button
              type="button"
              onClick={() => onShareProject(project)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E5E5] bg-white px-2.5 py-1.5 text-xs font-medium text-[#444444] hover:bg-[#F5F5F5] dark:border-[#333333] dark:bg-[#262626] dark:text-[#DDDDDD] dark:hover:bg-[#303030]"
              title="Condividi progetto"
            >
              <Users className="h-3.5 w-3.5 text-[#DC4C3E]" />
              <span>Condividi</span>
              {(project.sharedCount ?? 0) > 0 && (
                <span className="rounded-full bg-[#DC4C3E]/15 px-1.5 text-[10px] font-bold text-[#DC4C3E] dark:text-[#FF7A6E]">
                  {project.sharedCount}
                </span>
              )}
            </button>
          )}
          {isShared && onLeaveProject && (
            <button
              type="button"
              onClick={() => onLeaveProject(project)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D1453B]/30 px-2.5 py-1.5 text-xs font-medium text-[#D1453B] hover:bg-[#D1453B]/10 dark:text-[#FF7A6E]"
              title="Lascia progetto condiviso"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Lascia</span>
            </button>
          )}

          {/* Selettore vista: Lista | Workflow | Bacheca (Colonne dinamiche) */}
          <div className="inline-flex rounded-lg border border-[#E5E5E5] bg-[#FCFAF8] p-0.5 text-xs dark:border-[#333333] dark:bg-[#262626]">
            <button
              type="button"
              onClick={() => updateProject(project.id, { viewMode: 'list' })}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                project.viewMode === 'list'
                  ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-white'
                  : 'text-[#666666] dark:text-[#AAAAAA]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Lista
            </button>
            <button
              type="button"
              onClick={() => updateProject(project.id, { viewMode: 'workflow' })}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                project.viewMode === 'workflow'
                  ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-white'
                  : 'text-[#666666] dark:text-[#AAAAAA]'
              }`}
              title="Workflow a 3 colonne fisse di stato (Da fare → In corso → Completato)"
            >
              <Kanban className="h-3.5 w-3.5" />
              Workflow
            </button>
            <button
              type="button"
              onClick={() => updateProject(project.id, { viewMode: 'board' })}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                project.viewMode === 'board'
                  ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-white'
                  : 'text-[#666666] dark:text-[#AAAAAA]'
              }`}
              title="Bacheca a colonne dinamiche raggruppate per attributo"
            >
              <Columns3 className="h-3.5 w-3.5" />
              Bacheca
            </button>
          </div>
        </div>
      </div>

      {/* Sub-toolbar for dynamic Board View: Raggruppa per... */}
      {project.viewMode === 'board' && (
        <div className="mx-auto mb-3 flex w-full max-w-5xl items-center justify-between gap-2 px-4 sm:px-8">
          <div className="flex items-center gap-2 text-xs text-[#666666] dark:text-[#AAAAAA]">
            <span className="font-semibold">Raggruppa per:</span>
            <select
              value={boardGroupBy}
              onChange={(e) => {
                setBoardGroupBy(e.target.value as BoardGroupBy);
                setAddingBoardColId(null);
              }}
              className="rounded-lg border border-[#E0E0E0] bg-white px-2.5 py-1 text-xs font-medium text-[#202020] outline-none dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#EDEDED]"
            >
              <option value="section">Sezioni</option>
              <option value="priority">Priorità</option>
              {!isShared && <option value="label">Etichetta</option>}
              <option value="weekday">Giorno della settimana</option>
            </select>
          </div>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        {project.viewMode === 'list' ? (
          <div className="mx-auto w-full max-w-3xl flex-1 space-y-6 overflow-y-auto px-4 pb-10 sm:px-8">
            {listColumns.map((col) => {
              const colTasks = tasksBySection.get(col.id) ?? [];
              const isCollapsed = col.section?.collapsed ?? false;

              return (
                <DroppableSectionBox key={getColumnId(col.id)} id={getColumnId(col.id)}>
                  {(col.section || projectSections.length > 0 || colTasks.length > 0) && (
                    <div
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openSectionMenu(col, colTasks, e.clientX, e.clientY);
                      }}
                      className="group mb-1 flex items-center justify-between border-b border-[#EEEEEE] pb-1.5 dark:border-[#2F2F2F]"
                    >
                      {col.section ? (
                        <button
                          type="button"
                          onClick={() =>
                            updateSection(col.section!.id, { collapsed: !isCollapsed })
                          }
                          className="flex items-center gap-1.5 text-sm font-bold"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="h-4 w-4 text-[#777777]" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-[#777777]" />
                          )}
                          <span>{col.title}</span>
                          <span className="text-xs font-normal text-[#888888]">
                            ({colTasks.length})
                          </span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#777777] dark:text-[#999999]">
                          <span>{col.title}</span>
                          <span>({colTasks.length})</span>
                        </div>
                      )}

                      <div className="flex items-center gap-1">
                        {colTasks.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleCopyGroupTasks(col.title, colTasks)}
                            className="rounded p-1.5 text-[#999999] opacity-100 hover:text-[#246FE0] md:p-1 md:opacity-0 md:group-hover:opacity-100"
                            title="Copia lista attività negli appunti"
                          >
                            <ClipboardCopy className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {!isReadOnly && (colTasks.length > 1 || Boolean(prioritySortMap[listSortKey(col.id)])) && (() => {
                          const sKey = listSortKey(col.id);
                          const isSortActive = Boolean(prioritySortMap[sKey]);
                          return (
                            <button
                              type="button"
                              onClick={() => void handleSortGroupByPriority(sKey, colTasks, col.title)}
                              className={`rounded p-1.5 md:p-1 ${
                                isSortActive
                                  ? 'bg-[#DC4C3E]/12 text-[#DC4C3E] ring-1 ring-[#DC4C3E]/30 opacity-100 dark:bg-[#DC4C3E]/20 dark:text-[#FF7A6E]'
                                  : 'text-[#999999] opacity-100 hover:text-[#DC4C3E] md:opacity-0 md:group-hover:opacity-100'
                              }`}
                              title={
                                isSortActive
                                  ? 'Ordinamento automatico per priorità attivo (clicca per disattivare)'
                                  : 'Ordina sezione per priorità (fisso P1 → P4)'
                              }
                            >
                              <ArrowUpDown className="h-3.5 w-3.5" />
                            </button>
                          );
                        })()}
                        {!isReadOnly && col.section && (
                          <button
                            type="button"
                            onClick={() => deleteSectionCascade(col.section!.id)}
                            className="rounded p-1.5 text-[#999999] opacity-100 hover:text-[#D1453B] md:p-1 md:opacity-0 md:group-hover:opacity-100"
                            title="Elimina sezione e relative attività"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {!isCollapsed && (
                    <SortableContext
                      items={colTasks.map((t) => t.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="min-h-[8px]">
                        {colTasks.map((task) =>
                          editingTaskId === task.id && !isReadOnly ? (
                            <div key={task.id} className="my-2">
                              <InlineTaskEditor
                                projects={
                                  isShared ? [project] : projects.filter((p) => p.shareRole !== 'viewer')
                                }
                                sections={sections}
                                labels={isShared ? [] : labels}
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
                            <SortableListTask
                              key={task.id}
                              task={task}
                              project={project}
                              labels={labels}
                              readOnly={isReadOnly}
                              subtaskStats={subtaskStatsByParent.get(task.id)}
                              onToggleComplete={onToggleComplete}
                              onOpenDetail={onOpenDetail}
                              onEditInline={(t) => setEditingTaskId(t.id)}
                              onDelete={onDeleteTask}
                            />
                          )
                        )}
                      </div>

                      {!isReadOnly &&
                        (addingInSection === col.id ? (
                          <div className="mt-2">
                            <InlineTaskEditor
                              projects={
                                isShared ? [project] : projects.filter((p) => p.shareRole !== 'viewer')
                              }
                              sections={sections}
                              labels={isShared ? [] : labels}
                              defaultProjectId={project.id}
                              defaultSectionId={col.id}
                              onSubmit={async (values) => {
                                await onCreateTask(values);
                                setAddingInSection(undefined);
                              }}
                              onCancel={() => setAddingInSection(undefined)}
                            />
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setAddingInSection(col.id)}
                            className="group mt-1.5 flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-[#777777] hover:text-[#DC4C3E] dark:text-[#999999]"
                          >
                            <Plus className="h-4 w-4 text-[#DC4C3E]" />
                            <span>Aggiungi attività</span>
                          </button>
                        ))}
                    </SortableContext>
                  )}
                </DroppableSectionBox>
              );
            })}

            {!isReadOnly && (
              <div className="pt-2">
                {addingSection ? (
                  <form onSubmit={handleAddSection} className="flex items-center gap-2">
                    <input
                      type="text"
                      autoFocus
                      value={newSectionName}
                      onChange={(e) => setNewSectionName(e.target.value)}
                      placeholder="Nome sezione..."
                      className="flex-1 rounded-lg border border-[#DDDDDD] bg-transparent px-3 py-1.5 text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A]"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-[#DC4C3E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C53727]"
                    >
                      Aggiungi sezione
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingSection(false)}
                      className="rounded-lg px-2.5 py-1.5 text-xs text-[#666666] hover:bg-[#F0F0F0] dark:hover:bg-[#303030]"
                    >
                      Annulla
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingSection(true)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-transparent py-2 text-xs font-semibold text-[#888888] transition-colors hover:border-[#DC4C3E]/40 hover:text-[#DC4C3E]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Aggiungi sezione
                  </button>
                )}
              </div>
            )}

            {completedFooter}
          </div>
        ) : project.viewMode === 'workflow' ? (
          /* WORKFLOW BOARD (3 colonne fisse di stato: Da fare -> In corso -> Completato) */
          <div className="mx-auto flex w-full max-w-5xl flex-1 snap-x snap-mandatory scroll-pl-4 items-start gap-4 overflow-x-auto px-4 pb-8 sm:snap-none sm:px-8">
            {WORKFLOW_COLUMNS.map((col) => {
              const colTasks = tasksByWorkflowCol[col.status];
              return (
                <DroppableSectionBox
                  key={getWorkflowColumnId(col.status)}
                  id={getWorkflowColumnId(col.status)}
                  className="flex max-h-full w-[85vw] max-w-[340px] shrink-0 snap-center flex-col rounded-2xl bg-[#F8F6F4] p-3 sm:w-[310px] sm:flex-1 sm:snap-none dark:bg-[#222222]"
                >
                  <div
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openWorkflowColumnMenu(col, colTasks, e.clientX, e.clientY);
                    }}
                    className="mb-2.5 flex items-center justify-between rounded-lg px-1 py-0.5"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: col.dotColor }}
                      />
                      <h2 className="text-sm font-bold">{col.title}</h2>
                      <span className="rounded-full bg-black/5 px-2 py-0.5 text-[11px] font-medium text-[#666666] dark:bg-white/10 dark:text-[#AAAAAA]">
                        {colTasks.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      {col.status === 'in_progress' && !isReadOnly && colTasks.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleCompleteAllInProgress()}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#058527]/12 px-2 py-1 text-[11px] font-semibold text-[#058527] hover:bg-[#058527]/20 dark:text-[#4BB543]"
                          title="Segna tutte le attività in corso come completate"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          <span>Completa tutte</span>
                        </button>
                      )}
                      {colTasks.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleCopyGroupTasks(col.title, colTasks)}
                          className="rounded p-1 text-[#888888] hover:bg-black/5 hover:text-[#246FE0] dark:hover:bg-white/10"
                          title="Copia lista attività"
                        >
                          <ClipboardCopy className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {!isReadOnly && (colTasks.length > 1 || Boolean(prioritySortMap[workflowSortKey(col.status)])) && (() => {
                        const wfKey = workflowSortKey(col.status);
                        const isWfSortActive = Boolean(prioritySortMap[wfKey]);
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              void handleSortGroupByPriority(
                                wfKey,
                                colTasks,
                                col.title,
                                col.status === 'done'
                              )
                            }
                            className={`rounded p-1 ${
                              isWfSortActive
                                ? 'bg-[#DC4C3E]/12 text-[#DC4C3E] ring-1 ring-[#DC4C3E]/30 dark:bg-[#DC4C3E]/20 dark:text-[#FF7A6E]'
                                : 'text-[#888888] hover:bg-black/5 hover:text-[#DC4C3E] dark:hover:bg-white/10'
                            }`}
                            title={
                              isWfSortActive
                                ? 'Ordinamento per priorità attivo (clicca per disattivare)'
                                : 'Ordina colonna per priorità (fisso P1 → P4)'
                            }
                          >
                            <ArrowUpDown className="h-3.5 w-3.5" />
                          </button>
                        );
                      })()}
                    </div>
                  </div>

                  <SortableContext
                    items={colTasks.map((t) => t.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="min-h-[48px] space-y-2.5 overflow-y-auto pr-0.5">
                      {colTasks.map((task) => (
                        <BoardCard
                          key={task.id}
                          task={task}
                          project={project}
                          labels={labels}
                          readOnly={isReadOnly}
                          showWorkflowActions
                          subtaskStats={subtaskStatsByParent.get(task.id)}
                          onToggleComplete={onToggleComplete}
                          onOpenDetail={onOpenDetail}
                          onDeleteTask={onDeleteTask}
                        />
                      ))}
                    </div>
                  </SortableContext>

                  {!isReadOnly && col.status !== 'done' && (
                    <div className="mt-2.5">
                      {addingWorkflowCol === col.status ? (
                        <InlineTaskEditor
                          projects={
                            isShared ? [project] : projects.filter((p) => p.shareRole !== 'viewer')
                          }
                          sections={sections}
                          labels={isShared ? [] : labels}
                          defaultProjectId={project.id}
                          defaultKanbanStatus={col.status}
                          submitLabel="Aggiungi"
                          onSubmit={async (values) => {
                            await onCreateTask({ ...values, kanbanStatus: col.status });
                            setAddingWorkflowCol(null);
                          }}
                          onCancel={() => setAddingWorkflowCol(null)}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setAddingWorkflowCol(col.status)}
                          className="flex w-full items-center gap-1.5 rounded-xl px-2 py-2 text-xs font-medium text-[#666666] hover:bg-black/5 hover:text-[#DC4C3E] dark:text-[#AAAAAA] dark:hover:bg-white/5"
                        >
                          <Plus className="h-4 w-4 text-[#DC4C3E]" />
                          Aggiungi attività
                        </button>
                      )}
                    </div>
                  )}
                </DroppableSectionBox>
              );
            })}
          </div>
        ) : (
          /* BOARD VIEW / BACHECA (colonne dinamiche raggruppate per attributo scelto) */
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="mx-auto flex w-full max-w-5xl flex-1 snap-x snap-mandatory scroll-pl-4 items-start gap-4 overflow-x-auto px-4 pb-6 sm:snap-none sm:px-8">
              {dynamicBoardColumns.map((col) => (
                <DroppableSectionBox
                  key={col.colId}
                  id={col.colId}
                  className="flex max-h-full w-[85vw] max-w-[320px] shrink-0 snap-center flex-col rounded-2xl bg-[#F8F6F4] p-3 sm:w-[300px] sm:snap-none dark:bg-[#222222]"
                >
                  <div
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openBoardColumnMenu(col, e.clientX, e.clientY);
                    }}
                    className="mb-2.5 flex items-center justify-between rounded-lg px-1 py-0.5"
                  >
                    <div className="flex items-center gap-2">
                      {col.dotColor && (
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: col.dotColor }}
                        />
                      )}
                      <h2 className="text-sm font-bold">{col.title}</h2>
                      <span className="rounded-full bg-black/5 px-2 py-0.5 text-[11px] font-medium text-[#666666] dark:bg-white/10 dark:text-[#AAAAAA]">
                        {col.tasks.length}
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5">
                      {col.tasks.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleCopyGroupTasks(col.title, col.tasks)}
                          className="rounded p-1 text-[#888888] hover:bg-black/5 hover:text-[#246FE0] dark:hover:bg-white/10"
                          title="Copia lista attività"
                        >
                          <ClipboardCopy className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {!isReadOnly && (col.tasks.length > 1 || Boolean(prioritySortMap[boardSortKey(col.colId)])) && (() => {
                        const bKey = boardSortKey(col.colId);
                        const isBoardSortActive = Boolean(prioritySortMap[bKey]);
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              void handleSortGroupByPriority(bKey, col.tasks, col.title)
                            }
                            className={`rounded p-1 ${
                              isBoardSortActive
                                ? 'bg-[#DC4C3E]/12 text-[#DC4C3E] ring-1 ring-[#DC4C3E]/30 dark:bg-[#DC4C3E]/20 dark:text-[#FF7A6E]'
                                : 'text-[#888888] hover:bg-black/5 hover:text-[#DC4C3E] dark:hover:bg-white/10'
                            }`}
                            title={
                              isBoardSortActive
                                ? 'Ordinamento per priorità attivo (clicca per disattivare)'
                                : 'Ordina per priorità (fisso P1 → P4)'
                            }
                          >
                            <ArrowUpDown className="h-3.5 w-3.5" />
                          </button>
                        );
                      })()}
                      {col.section && !isReadOnly && (
                        <button
                          type="button"
                          onClick={() => deleteSectionCascade(col.section!.id)}
                          className="rounded p-1 text-[#999999] hover:text-[#D1453B]"
                          title="Elimina sezione"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <SortableContext
                    items={col.tasks.map((t) => t.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="min-h-[48px] space-y-2.5 overflow-y-auto pr-0.5">
                      {col.tasks.map((task) => (
                        <BoardCard
                          key={task.id}
                          task={task}
                          project={project}
                          labels={labels}
                          readOnly={isReadOnly}
                          subtaskStats={subtaskStatsByParent.get(task.id)}
                          onToggleComplete={onToggleComplete}
                          onOpenDetail={onOpenDetail}
                          onDeleteTask={onDeleteTask}
                        />
                      ))}
                    </div>
                  </SortableContext>

                  {!isReadOnly && (
                    <div className="mt-2.5">
                      {addingBoardColId === col.colId ? (
                        <InlineTaskEditor
                          projects={
                            isShared ? [project] : projects.filter((p) => p.shareRole !== 'viewer')
                          }
                          sections={sections}
                          labels={isShared ? [] : labels}
                          defaultProjectId={project.id}
                          defaultSectionId={col.defaultSectionId ?? null}
                          defaultDueDate={col.defaultDueDate ?? null}
                          submitLabel="Aggiungi"
                          onSubmit={async (values) => {
                            await onCreateTask({
                              ...values,
                              priority: col.defaultPriority ?? values.priority,
                              labelIds:
                                col.defaultLabelIds && col.defaultLabelIds.length > 0
                                  ? Array.from(new Set([...values.labelIds, ...col.defaultLabelIds]))
                                  : values.labelIds,
                            });
                            setAddingBoardColId(null);
                          }}
                          onCancel={() => setAddingBoardColId(null)}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setAddingBoardColId(col.colId)}
                          className="flex w-full items-center gap-1.5 rounded-xl px-2 py-2 text-xs font-medium text-[#666666] hover:bg-black/5 hover:text-[#DC4C3E] dark:text-[#AAAAAA] dark:hover:bg-white/5"
                        >
                          <Plus className="h-4 w-4 text-[#DC4C3E]" />
                          Aggiungi attività
                        </button>
                      )}
                    </div>
                  )}
                </DroppableSectionBox>
              ))}

              {/* Colonna Nuova Sezione (quando raggruppato per Sezioni) */}
              {boardGroupBy === 'section' && !isReadOnly && (
                <div className="w-[280px] shrink-0">
                  {addingSection ? (
                    <form
                      onSubmit={handleAddSection}
                      className="rounded-2xl border border-[#E5E5E5] bg-white p-3 dark:border-[#3A3A3A] dark:bg-[#252525]"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={newSectionName}
                        onChange={(e) => setNewSectionName(e.target.value)}
                        placeholder="Nome della sezione"
                        className="w-full rounded-lg border border-[#DDDDDD] bg-transparent px-2.5 py-1.5 text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A]"
                      />
                      <div className="mt-2 flex gap-2">
                        <button
                          type="submit"
                          className="rounded-lg bg-[#DC4C3E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C53727]"
                        >
                          Aggiungi sezione
                        </button>
                        <button
                          type="button"
                          onClick={() => setAddingSection(false)}
                          className="rounded-lg px-2.5 py-1.5 text-xs text-[#666666]"
                        >
                          Annulla
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingSection(true)}
                      className="flex w-full items-center gap-2 rounded-2xl border border-dashed border-[#DDDDDD] px-4 py-3 text-xs font-semibold text-[#666666] hover:border-[#DC4C3E] hover:text-[#DC4C3E] dark:border-[#3A3A3A] dark:text-[#AAAAAA]"
                    >
                      <Plus className="h-4 w-4" />
                      Aggiungi sezione
                    </button>
                  )}
                </div>
              )}
            </div>

            {completedProjectTasks.length > 0 && (
              <div className="mx-auto w-full max-w-5xl px-4 pb-6 sm:px-8">
                {completedFooter}
              </div>
            )}
          </div>
        )}

        <DragOverlay>
          {activeDragTask ? (
            <div className="w-[280px]">
              <BoardCard
                task={activeDragTask}
                project={project}
                labels={labels}
                subtaskStats={subtaskStatsByParent.get(activeDragTask.id)}
                onToggleComplete={() => {}}
                onOpenDetail={() => {}}
                isOverlay
              />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
};
