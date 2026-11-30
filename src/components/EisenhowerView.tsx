import React, { useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { Calendar, CheckCircle2, Hash, LayoutGrid, Plus, Tag } from 'lucide-react';
import { useLongPress } from '../context/ContextMenuContext';
import { useTaskSelection } from '../context/TaskSelectionContext';
import { useToast } from '../context/ToastContext';
import { updateTask } from '../db/database';
import {
  INBOX_PROJECT_ID,
  PRIORITY_CONFIG,
  type Label,
  type Project,
  type Section,
  type Task,
} from '../types/todo';
import { formatDueDateLabel, getTodayISO } from '../utils/dateUtils';
import {
  EISENHOWER_QUADRANTS,
  classifyTaskQuadrant,
  getDefaultsForNewQuadrantTask,
  getTaskPatchForQuadrant,
  type EisenhowerQuadrant,
} from '../utils/eisenhower';
import { InlineTaskEditor, type TaskComposerValues } from './InlineTaskEditor';
import { TaskCheckbox } from './TaskCheckbox';

interface EisenhowerViewProps {
  tasks: Task[];
  projects: Project[];
  sections: Section[];
  labels: Label[];
  onCreateTask: (values: TaskComposerValues) => Promise<void>;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
}

const MatrixTaskCard: React.FC<{
  task: Task;
  project?: Project;
  labels: Label[];
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  isOverlay?: boolean;
}> = ({ task, project, labels, onToggleComplete, onOpenDetail, isOverlay }) => {
  const isReadOnly = project?.shareRole === 'viewer';
  const { isSelected, toggleSelect, handleItemClick, selectionCount } = useTaskSelection();
  const selected = !isOverlay && isSelected(task.id);

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `matrix:${task.id}`,
    data: { taskId: task.id },
    disabled: isReadOnly || selectionCount > 0,
  });

  const longPress = useLongPress(() => toggleSelect(task.id), Boolean(isOverlay), 450);

  const dateInfo = formatDueDateLabel(task.dueDate, task.dueTime);
  const taskLabels = labels.filter((l) => task.labelIds.includes(l.id));

  return (
    <div
      ref={setNodeRef}
      {...(isReadOnly ? {} : attributes)}
      {...(isReadOnly ? {} : listeners)}
      data-task-id={isOverlay ? undefined : task.id}
      onTouchStart={longPress.onTouchStart}
      onTouchMove={longPress.onTouchMove}
      onTouchEnd={longPress.onTouchEnd}
      onTouchCancel={longPress.onTouchCancel}
      onMouseDown={(e) => {
        if (e.shiftKey) {
          e.preventDefault();
          return;
        }
        if (!isReadOnly) listeners?.onMouseDown?.(e);
      }}
      onClick={(e) => {
        if (longPress.shouldSuppressClick()) return;
        if (handleItemClick(e, task.id)) return;
        onOpenDetail(task);
      }}
      className={`rounded-xl border bg-white p-3 shadow-2xs transition-all hover:shadow-md dark:bg-[#262626] ${
        isReadOnly ? 'cursor-pointer opacity-80' : 'cursor-grab active:cursor-grabbing'
      } ${
        selected
          ? 'border-[#DC4C3E] ring-2 ring-[#DC4C3E]/30'
          : 'border-[#E6E6E6] dark:border-[#353535]'
      } ${isDragging && !isOverlay ? 'opacity-35' : ''} ${
        isOverlay ? 'rotate-1 shadow-xl ring-2 ring-[#DC4C3E]/40' : ''
      }`}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5">
          <TaskCheckbox
            priority={task.priority}
            checked={task.isCompleted}
            size="sm"
            disabled={isReadOnly}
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
            <p className="mt-0.5 line-clamp-1 text-xs text-[#777777] dark:text-[#999999]">
              {task.description}
            </p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span
              className="rounded px-1.5 py-0.5 font-semibold"
              style={{
                color: PRIORITY_CONFIG[task.priority].color,
                backgroundColor: PRIORITY_CONFIG[task.priority].bgTint,
              }}
            >
              {PRIORITY_CONFIG[task.priority].shortLabel}
            </span>
            {task.dueDate && (
              <span
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${
                  dateInfo.tone === 'overdue' && !task.isCompleted
                    ? 'bg-red-50 text-[#D1453B] dark:bg-red-950/30'
                    : 'bg-[#F5F5F5] text-[#666666] dark:bg-[#333333] dark:text-[#AAAAAA]'
                }`}
              >
                <Calendar className="h-3 w-3" />
                {dateInfo.text}
              </span>
            )}
            {taskLabels.slice(0, 2).map((lbl) => (
              <span
                key={lbl.id}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5"
                style={{ color: lbl.color, backgroundColor: `${lbl.color}18` }}
              >
                <Tag className="h-2.5 w-2.5" />
                {lbl.name}
              </span>
            ))}
            {project && (
              <span className="ml-auto inline-flex items-center gap-1 text-[#777777] dark:text-[#AAAAAA]">
                {project.emoji ? (
                  <span>{project.emoji}</span>
                ) : (
                  <Hash className="h-3 w-3" style={{ color: project.color }} />
                )}
                <span className="max-w-[90px] truncate">{project.name}</span>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const DroppableQuadrantBox: React.FC<{
  quadrantId: EisenhowerQuadrant;
  className: string;
  children: React.ReactNode;
}> = ({ quadrantId, className, children }) => {
  const { setNodeRef, isOver } = useDroppable({ id: `quad:${quadrantId}` });
  return (
    <div
      ref={setNodeRef}
      className={`${className} ${isOver ? 'ring-2 ring-[#DC4C3E] ring-offset-1 dark:ring-offset-[#1E1E1E]' : ''}`}
    >
      {children}
    </div>
  );
};

export const EisenhowerView: React.FC<EisenhowerViewProps> = ({
  tasks,
  projects,
  sections,
  labels,
  onCreateTask,
  onToggleComplete,
  onOpenDetail,
}) => {
  const { showToast } = useToast();
  const todayISO = getTodayISO();

  const [urgencyDays, setUrgencyDays] = useState<number>(2);
  const [filterProjectId, setFilterProjectId] = useState<string>('all');
  const [showCompleted, setShowCompleted] = useState(false);
  const [addingQuadrant, setAddingQuadrant] = useState<EisenhowerQuadrant | null>(null);
  const [activeDragTaskId, setActiveDragTaskId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } })
  );

  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const filteredTopTasks = useMemo(() => {
    return tasks
      .filter((t) => t.parentId === null)
      .filter((t) => (showCompleted ? true : !t.isCompleted))
      .filter((t) => (filterProjectId === 'all' ? true : t.projectId === filterProjectId))
      .sort(
        (a, b) =>
          Number(a.isCompleted) - Number(b.isCompleted) ||
          a.priority - b.priority ||
          (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
          a.order - b.order
      );
  }, [filterProjectId, showCompleted, tasks]);

  const tasksByQuadrant = useMemo(() => {
    const map: Record<EisenhowerQuadrant, Task[]> = { q1: [], q2: [], q3: [], q4: [] };
    for (const t of filteredTopTasks) {
      map[classifyTaskQuadrant(t, todayISO, urgencyDays)].push(t);
    }
    return map;
  }, [filteredTopTasks, todayISO, urgencyDays]);

  const handleDragStart = (e: DragStartEvent) => {
    const taskId = e.active.data.current?.taskId as string | undefined;
    if (taskId) setActiveDragTaskId(taskId);
  };

  const handleDragEnd = async (e: DragEndEvent) => {
    setActiveDragTaskId(null);
    const { active, over } = e;
    if (!over) return;
    const overId = String(over.id);
    if (!overId.startsWith('quad:')) return;
    const targetQuad = overId.slice(5) as EisenhowerQuadrant;

    const taskId = active.data.current?.taskId as string | undefined;
    if (!taskId) return;
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;

    const proj = projectsById.get(task.projectId);
    if (proj?.shareRole === 'viewer') return;

    const currentQuad = classifyTaskQuadrant(task, todayISO, urgencyDays);
    if (currentQuad === targetQuad) return;

    const patch = getTaskPatchForQuadrant(task, targetQuad, todayISO, urgencyDays);
    if (Object.keys(patch).length > 0) {
      await updateTask(task.id, patch);
      const quadMeta = EISENHOWER_QUADRANTS.find((q) => q.id === targetQuad);
      showToast({ message: `Spostata in "${quadMeta?.title ?? targetQuad}"` });
    }
  };

  const activeDragTask = activeDragTaskId
    ? tasks.find((t) => t.id === activeDragTaskId) ?? null
    : null;

  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div className="mx-auto flex h-full w-full max-w-6xl flex-col px-4 pt-3 pb-8 sm:px-8 sm:py-6">
        {/* Toolbar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <LayoutGrid className="hidden h-5 w-5 text-[#884DFF] md:block" />
            <div>
              <h1 className="hidden text-2xl font-bold tracking-tight md:block">
                Matrice di Eisenhower
              </h1>
              <p className="text-xs text-[#777777] dark:text-[#999999]">
                Posizionamento automatico per priorità (P1/P2 = Importante) e scadenza · Trascina tra i quadranti
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex items-center gap-1 rounded-lg border border-[#E5E5E5] bg-[#FCFAF8] p-0.5 dark:border-[#333333] dark:bg-[#262626]">
              <span className="px-2 font-semibold text-[#666666] dark:text-[#AAAAAA]">Urgenza:</span>
              {[
                { days: 0, label: 'Oggi' },
                { days: 2, label: 'Entro 2g' },
                { days: 7, label: 'Entro 7g' },
              ].map((opt) => (
                <button
                  key={opt.days}
                  type="button"
                  onClick={() => setUrgencyDays(opt.days)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    urgencyDays === opt.days
                      ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-white'
                      : 'text-[#666666] dark:text-[#AAAAAA]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              value={filterProjectId}
              onChange={(e) => setFilterProjectId(e.target.value)}
              className="rounded-lg border border-[#E5E5E5] bg-white px-2.5 py-1.5 text-xs outline-none dark:border-[#333333] dark:bg-[#262626]"
            >
              <option value="all">Tutti i progetti</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.emoji ? `${p.emoji} ` : ''}
                  {p.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowCompleted((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
                showCompleted
                  ? 'border-[#058527] bg-[#058527]/10 text-[#058527] dark:text-[#4BB543]'
                  : 'border-[#E5E5E5] text-[#666666] hover:bg-[#F5F5F5] dark:border-[#333333] dark:text-[#AAAAAA] dark:hover:bg-[#2C2C2C]'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Completate
            </button>
          </div>
        </div>

        {/* 2x2 Grid */}
        <div className="grid flex-1 grid-cols-1 gap-4 md:grid-cols-2">
          {EISENHOWER_QUADRANTS.map((quad) => {
            const qTasks = tasksByQuadrant[quad.id];
            const defaults = getDefaultsForNewQuadrantTask(quad.id, todayISO, urgencyDays);
            const editableProjects = projects.filter((p) => p.shareRole !== 'viewer');
            const defaultProjId =
              filterProjectId !== 'all' &&
              editableProjects.some((p) => p.id === filterProjectId)
                ? filterProjectId
                : INBOX_PROJECT_ID;

            return (
              <DroppableQuadrantBox
                key={quad.id}
                quadrantId={quad.id}
                className={`flex min-h-[260px] flex-col rounded-2xl border p-3.5 transition-colors ${quad.borderClass} ${quad.bgTintClass}`}
              >
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className="rounded-md px-1.5 py-0.5 text-[10px] font-bold text-white"
                        style={{ backgroundColor: quad.accentColor }}
                      >
                        {quad.badge}
                      </span>
                      <h2 className="text-sm font-bold text-[#202020] dark:text-[#EDEDED]">
                        {quad.title}
                      </h2>
                      <span className="rounded-full bg-black/5 px-2 py-0.5 text-[11px] font-semibold text-[#666666] dark:bg-white/10 dark:text-[#AAAAAA]">
                        {qTasks.length}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#666666] dark:text-[#999999]">
                      {quad.subtitle}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setAddingQuadrant(quad.id)}
                    className="rounded-lg p-1.5 text-[#666666] hover:bg-black/5 hover:text-[#DC4C3E] dark:text-[#AAAAAA] dark:hover:bg-white/10"
                    title={`Aggiungi in "${quad.title}"`}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>

                {addingQuadrant === quad.id && (
                  <div className="mb-3">
                    <InlineTaskEditor
                      projects={editableProjects}
                      sections={sections}
                      labels={labels}
                      defaultProjectId={defaultProjId}
                      defaultDueDate={defaults.dueDate}
                      submitLabel="Aggiungi"
                      onSubmit={async (values) => {
                        await onCreateTask({
                          ...values,
                          priority: values.priority === 4 ? defaults.priority : values.priority,
                        });
                        setAddingQuadrant(null);
                      }}
                      onCancel={() => setAddingQuadrant(null)}
                    />
                  </div>
                )}

                <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                  {qTasks.length === 0 && addingQuadrant !== quad.id ? (
                    <div className="flex h-full min-h-[120px] items-center justify-center rounded-xl border border-dashed border-black/10 text-xs text-[#888888] dark:border-white/10">
                      Trascina qui un&apos;attività
                    </div>
                  ) : (
                    qTasks.map((task) => (
                      <MatrixTaskCard
                        key={task.id}
                        task={task}
                        project={projectsById.get(task.projectId)}
                        labels={labels}
                        onToggleComplete={onToggleComplete}
                        onOpenDetail={onOpenDetail}
                      />
                    ))
                  )}
                </div>
              </DroppableQuadrantBox>
            );
          })}
        </div>
      </div>

      <DragOverlay>
        {activeDragTask ? (
          <div className="w-[300px]">
            <MatrixTaskCard
              task={activeDragTask}
              project={projectsById.get(activeDragTask.projectId)}
              labels={labels}
              onToggleComplete={() => {}}
              onOpenDetail={() => {}}
              isOverlay
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
};
