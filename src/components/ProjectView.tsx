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
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns3,
  Copy,
  ExternalLink,
  Eye,
  Hash,
  List,
  ListTree,
  LogOut,
  Plus,
  Repeat,
  Star,
  Tag,
  Timer,
  Trash2,
  Users,
} from 'lucide-react';
import { useContextMenu, useLongPress, type ContextMenuItem } from '../context/ContextMenuContext';
import { usePomodoro } from '../context/PomodoroContext';
import { useToast } from '../context/ToastContext';
import {
  createSection,
  deleteSectionCascade,
  duplicateTask,
  moveTaskKanban,
  reorderTasks,
  updateProject,
  updateSection,
} from '../db/database';
import {
  PRIORITY_CONFIG,
  type KanbanStatus,
  type Label,
  type Project,
  type Section,
  type Task,
} from '../types/todo';
import { formatDueDateLabel } from '../utils/dateUtils';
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

function getColumnId(sectionId: string | null): string {
  return sectionId === null ? 'col:none' : `col:${sectionId}`;
}

function parseColumnId(colId: string): string | null | undefined {
  if (colId === 'col:none') return null;
  if (colId.startsWith('col:')) return colId.slice(4);
  return undefined;
}

function getKanbanColumnId(status: KanbanStatus): string {
  return `kanban:${status}`;
}

function parseKanbanColumnId(id: string): KanbanStatus | undefined {
  if (id === 'kanban:todo') return 'todo';
  if (id === 'kanban:in_progress') return 'in_progress';
  if (id === 'kanban:done') return 'done';
  return undefined;
}

function resolveTaskKanbanColumn(task: Task): KanbanStatus {
  if (task.isCompleted) return 'done';
  return task.kanbanStatus === 'in_progress' ? 'in_progress' : 'todo';
}

const KANBAN_COLUMNS: Array<{ status: KanbanStatus; title: string; dotColor: string }> = [
  { status: 'todo', title: 'To-do', dotColor: '#808080' },
  { status: 'in_progress', title: 'In progress', dotColor: '#246FE0' },
  { status: 'done', title: 'Done', dotColor: '#058527' },
];

// Sortable list item wrapper
const SortableListTask: React.FC<{
  task: Task;
  labels: Label[];
  subtaskStats?: { total: number; completed: number };
  readOnly?: boolean;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onEditInline: (task: Task) => void;
  onDelete: (task: Task) => void;
}> = ({
  task,
  labels,
  subtaskStats,
  readOnly = false,
  onToggleComplete,
  onOpenDetail,
  onEditInline,
  onDelete,
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: readOnly,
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

// Kanban card component
const KanbanCard: React.FC<{
  task: Task;
  labels: Label[];
  subtaskStats?: { total: number; completed: number };
  readOnly?: boolean;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onDeleteTask?: (task: Task) => void;
  isOverlay?: boolean;
}> = ({
  task,
  labels,
  subtaskStats,
  readOnly = false,
  onToggleComplete,
  onOpenDetail,
  onDeleteTask,
  isOverlay,
}) => {
  const { openContextMenu } = useContextMenu();
  const { startForTask } = usePomodoro();
  const { showToast } = useToast();

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: readOnly,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging && !isOverlay ? 0.35 : 1,
  };

  const currentCol = resolveTaskKanbanColumn(task);

  const openCardMenu = useCallback(
    (x: number, y: number) => {
      const items: ContextMenuItem[] = [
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
        items.push(
          { type: 'divider', id: 'div-move' },
          {
            type: 'row',
            id: 'move-col',
            label: 'Sposta in colonna',
            actions: KANBAN_COLUMNS.map((c) => ({
              id: c.status,
              label: c.title,
              active: currentCol === c.status,
              onSelect: () => void moveTaskKanban(task.id, c.status),
            })),
          },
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
    [currentCol, onDeleteTask, onOpenDetail, openContextMenu, readOnly, showToast, startForTask, task]
  );

  const longPress = useLongPress(openCardMenu, Boolean(isOverlay), 500);

  const dateInfo = formatDueDateLabel(task.dueDate, task.dueTime);
  const taskLabels = labels.filter((l) => task.labelIds.includes(l.id));

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...(readOnly ? {} : attributes)}
      {...(readOnly ? {} : listeners)}
      onTouchStart={longPress.onTouchStart}
      onTouchMove={longPress.onTouchMove}
      onTouchEnd={longPress.onTouchEnd}
      onTouchCancel={longPress.onTouchCancel}
      onContextMenu={(e) => {
        if (isOverlay) return;
        e.preventDefault();
        e.stopPropagation();
        openCardMenu(e.clientX, e.clientY);
      }}
      onClick={() => {
        if (longPress.shouldSuppressClick()) return;
        onOpenDetail(task);
      }}
      className={`${readOnly ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'} rounded-xl border border-[#E6E6E6] bg-white p-3 shadow-xs transition-shadow hover:shadow-md dark:border-[#353535] dark:bg-[#262626] ${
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
        taskLabels.length > 0) && (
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
        </div>
      )}
    </div>
  );
};

// Droppable container for section / column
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
  const { openContextMenu } = useContextMenu();
  const isShared = Boolean(project.shareRole && project.shareRole !== 'owner');
  const isReadOnly = project.shareRole === 'viewer';
  const [addingSection, setAddingSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');
  const [addingInSection, setAddingInSection] = useState<string | null | undefined>(undefined);
  const [addingKanbanCol, setAddingKanbanCol] = useState<KanbanStatus | null>(null);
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

  const allTopProjectTasks = useMemo(
    () => tasks.filter((t) => t.parentId === null && t.projectId === project.id),
    [tasks, project.id]
  );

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
    return map;
  }, [activeProjectTasks, projectSections]);

  const tasksByKanbanCol = useMemo(() => {
    const map: Record<KanbanStatus, Task[]> = {
      todo: [],
      in_progress: [],
      done: [],
    };
    for (const t of allTopProjectTasks) {
      map[resolveTaskKanbanColumn(t)].push(t);
    }
    map.todo.sort((a, b) => a.order - b.order);
    map.in_progress.sort((a, b) => a.order - b.order);
    map.done.sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
    return map;
  }, [allTopProjectTasks]);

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

    if (project.viewMode === 'board') {
      const activeTask = allTopProjectTasks.find((t) => t.id === activeId);
      if (!activeTask) return;

      const sourceCol = resolveTaskKanbanColumn(activeTask);
      let targetCol: KanbanStatus | undefined = parseKanbanColumnId(overId);
      let overTask: Task | undefined;

      if (!targetCol) {
        overTask = allTopProjectTasks.find((t) => t.id === overId);
        if (!overTask) return;
        targetCol = resolveTaskKanbanColumn(overTask);
      }

      if (sourceCol === targetCol) {
        const list = [...tasksByKanbanCol[sourceCol]];
        const oldIdx = list.findIndex((t) => t.id === activeId);
        const newIdx = overTask ? list.findIndex((t) => t.id === overId) : list.length - 1;
        if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return;

        const reordered = arrayMove(list, oldIdx, newIdx);
        await reorderTasks(reordered.map((t, idx) => ({ id: t.id, order: idx })));
      } else {
        const targetList = tasksByKanbanCol[targetCol].filter((t) => t.id !== activeId);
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

    // List mode section drag-and-drop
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

  const columns: Array<{ id: string | null; title: string; section?: Section }> = [
    { id: null, title: projectSections.length > 0 ? 'Senza sezione' : 'Attività' },
    ...projectSections.map((s) => ({ id: s.id, title: s.name, section: s })),
  ];

  const openSectionMenu = (section: Section, x: number, y: number) => {
    if (isReadOnly) return;
    openContextMenu(
      x,
      y,
      [
        {
          type: 'action',
          id: 'add-in-sec',
          label: 'Aggiungi attività qui',
          icon: <Plus className="h-3.5 w-3.5 text-[#DC4C3E]" />,
          onSelect: () => setAddingInSection(section.id),
        },
        {
          type: 'action',
          id: 'toggle-col',
          label: section.collapsed ? 'Espandi sezione' : 'Comprimi sezione',
          icon: <ArrowRight className="h-3.5 w-3.5" />,
          onSelect: () => void updateSection(section.id, { collapsed: !section.collapsed }),
        },
        { type: 'divider', id: 'div-sec' },
        {
          type: 'action',
          id: 'del-sec',
          label: 'Elimina sezione',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          danger: true,
          onSelect: () => void deleteSectionCascade(section.id),
        },
      ],
      section.name
    );
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header progetto */}
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 pt-3 pb-3 sm:px-8 sm:pt-6 sm:pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <Hash className="hidden h-6 w-6 md:block" style={{ color: project.color }} />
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
        </div>

        <div className="flex items-center gap-2">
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
              onClick={() => updateProject(project.id, { viewMode: 'board' })}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                project.viewMode === 'board'
                  ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-white'
                  : 'text-[#666666] dark:text-[#AAAAAA]'
              }`}
            >
              <Columns3 className="h-3.5 w-3.5" />
              Bacheca
            </button>
          </div>
        </div>
      </div>

      {/* Contenuto Lista o Bacheca Kanban 3-colonne */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        {project.viewMode === 'list' ? (
          <div className="mx-auto w-full max-w-3xl flex-1 space-y-6 overflow-y-auto px-4 pb-10 sm:px-8">
            {columns.map((col) => {
              const colTasks = tasksBySection.get(col.id) ?? [];
              const isCollapsed = col.section?.collapsed ?? false;

              return (
                <DroppableSectionBox key={getColumnId(col.id)} id={getColumnId(col.id)}>
                  {col.section && (
                    <div
                      onContextMenu={(e) => {
                        if (isReadOnly) return;
                        e.preventDefault();
                        openSectionMenu(col.section!, e.clientX, e.clientY);
                      }}
                      className="group mb-1 flex items-center justify-between border-b border-[#EEEEEE] pb-1.5 dark:border-[#2F2F2F]"
                    >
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

                      {!isReadOnly && (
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

            {/* Aggiungi sezione in modalità Lista */}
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

            {/* Attività completate del progetto (comprimibile in basso) */}
            {completedProjectTasks.length > 0 && (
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
            )}
          </div>
        ) : (
          /* Modalità Bacheca Kanban a 3 colonne (To-do, In progress, Done) */
          <div className="mx-auto flex w-full max-w-5xl flex-1 snap-x snap-mandatory scroll-pl-4 items-start gap-4 overflow-x-auto px-4 pb-8 sm:snap-none sm:px-8">
            {KANBAN_COLUMNS.map((col) => {
              const colTasks = tasksByKanbanCol[col.status];
              return (
                <DroppableSectionBox
                  key={getKanbanColumnId(col.status)}
                  id={getKanbanColumnId(col.status)}
                  className="flex max-h-full w-[85vw] max-w-[340px] shrink-0 snap-center flex-col rounded-2xl bg-[#F8F6F4] p-3 sm:w-[310px] sm:flex-1 sm:snap-none dark:bg-[#222222]"
                >
                  <div className="mb-2.5 flex items-center justify-between px-1">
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
                  </div>

                  <SortableContext
                    items={colTasks.map((t) => t.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="min-h-[48px] space-y-2.5 overflow-y-auto pr-0.5">
                      {colTasks.map((task) => (
                        <KanbanCard
                          key={task.id}
                          task={task}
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

                  {!isReadOnly && col.status !== 'done' && (
                    <div className="mt-2.5">
                      {addingKanbanCol === col.status ? (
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
                            setAddingKanbanCol(null);
                          }}
                          onCancel={() => setAddingKanbanCol(null)}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setAddingKanbanCol(col.status)}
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
        )}

        <DragOverlay>
          {activeDragTask ? (
            <div className="w-[280px]">
              <KanbanCard
                task={activeDragTask}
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
