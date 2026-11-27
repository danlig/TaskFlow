import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import {
  CalendarRange,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  GripVertical,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useToast } from '../context/ToastContext';
import { updateTask } from '../db/database';
import { PRIORITY_CONFIG, type Priority, type Project, type Task } from '../types/todo';
import { addDaysISO, getTodayISO, getWeekdayShort, parseISODate } from '../utils/dateUtils';
import {
  addMinutesToHHMM,
  estimateTaskDurationMinutes,
  formatDurationMinutes,
} from '../utils/durationEstimate';
import { TaskCheckbox } from './TaskCheckbox';

interface CalendarViewProps {
  tasks: Task[];
  projects: Project[];
  subtaskStatsByParent: Map<string, { total: number; completed: number }>;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onQuickAddAtSlot?: (dueDate: string, dueTime: string) => void;
}

const HOURS_STORAGE_KEY = 'taskflow_calendar_hours';
const SLOT_HEIGHT_PX = 28; // 30 minutes = 28px -> 56px per hour

interface HourRange {
  startHour: number;
  endHour: number;
}

function loadHourRange(): HourRange {
  try {
    const raw = localStorage.getItem(HOURS_STORAGE_KEY);
    if (!raw) return { startHour: 0, endHour: 24 };
    const parsed = JSON.parse(raw) as Partial<HourRange>;
    const startHour =
      typeof parsed.startHour === 'number' &&
      Number.isInteger(parsed.startHour) &&
      parsed.startHour >= 0 &&
      parsed.startHour <= 23
        ? parsed.startHour
        : 0;
    const endHour =
      typeof parsed.endHour === 'number' &&
      Number.isInteger(parsed.endHour) &&
      parsed.endHour > startHour &&
      parsed.endHour <= 24
        ? parsed.endHour
        : 24;
    return { startHour, endHour };
  } catch {
    return { startHour: 0, endHour: 24 };
  }
}

function getMondayISO(iso: string): string {
  const d = parseISODate(iso);
  const day = d.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return addDaysISO(iso, diffToMonday);
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

const DraggableBacklogCard: React.FC<{
  task: Task;
  project?: Project;
  estimatedMinutes: number;
  onOpenDetail: (task: Task) => void;
}> = ({ task, project, estimatedMinutes, onOpenDetail }) => {
  const isReadOnly = project?.shareRole === 'viewer';
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `backlog:${task.id}`,
    data: { taskId: task.id },
    disabled: isReadOnly,
  });

  return (
    <div
      ref={setNodeRef}
      {...(isReadOnly ? {} : attributes)}
      {...(isReadOnly ? {} : listeners)}
      onClick={() => onOpenDetail(task)}
      className={`group flex items-start gap-2 rounded-xl border border-[#E6E6E6] bg-white p-2.5 text-xs shadow-2xs transition-all hover:border-[#DC4C3E]/50 dark:border-[#353535] dark:bg-[#262626] ${
        isReadOnly ? 'cursor-pointer opacity-75' : 'cursor-grab active:cursor-grabbing'
      } ${isDragging ? 'opacity-40' : ''}`}
    >
      {!isReadOnly && (
        <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#AAAAAA]" />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-[#202020] dark:text-[#EDEDED]">{task.title}</div>
        <div className="mt-1 flex items-center gap-2 text-[11px] text-[#777777] dark:text-[#999999]">
          <span
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold"
            style={{
              color: PRIORITY_CONFIG[task.priority].color,
              backgroundColor: PRIORITY_CONFIG[task.priority].bgTint,
            }}
          >
            {PRIORITY_CONFIG[task.priority].shortLabel}
          </span>
          <span className="inline-flex items-center gap-0.5 font-medium">
            <Clock className="h-3 w-3" />
            {formatDurationMinutes(estimatedMinutes)}
          </span>
          {project && (
            <span className="ml-auto truncate text-[10px]" style={{ color: project.color }}>
              {project.name}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

const DroppableTimeSlot: React.FC<{
  isoDate: string;
  hhmm: string;
  isHourStart: boolean;
  onSelectEmptySlot?: (isoDate: string, hhmm: string) => void;
}> = ({ isoDate, hhmm, isHourStart, onSelectEmptySlot }) => {
  const { setNodeRef, isOver } = useDroppable({
    id: `slot:${isoDate}|${hhmm}`,
  });

  return (
    <div
      ref={setNodeRef}
      onClick={() => onSelectEmptySlot?.(isoDate, hhmm)}
      title={`Crea attività alle ${hhmm}`}
      style={{ height: SLOT_HEIGHT_PX }}
      className={`group/slot relative cursor-pointer transition-colors hover:bg-[#DC4C3E]/[0.06] ${
        isHourStart
          ? 'border-t border-[#EEEEEE] dark:border-[#2E2E2E]'
          : 'border-t border-dashed border-[#F5F5F5] dark:border-[#272727]'
      } ${isOver ? 'bg-[#DC4C3E]/15 ring-1 ring-inset ring-[#DC4C3E]/50' : ''}`}
    >
      <span className="pointer-events-none absolute top-0.5 right-1.5 hidden text-[10px] font-semibold text-[#DC4C3E] group-hover/slot:inline dark:text-[#FF7A6E]">
        + {hhmm}
      </span>
    </div>
  );
};

const ScheduledBlock: React.FC<{
  task: Task;
  project?: Project;
  durationMinutes: number;
  startHour: number;
  endHour: number;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
}> = ({
  task,
  project,
  durationMinutes,
  startHour,
  endHour,
  onToggleComplete,
  onOpenDetail,
}) => {
  const isReadOnly = project?.shareRole === 'viewer';
  const [resizingMinutes, setResizingMinutes] = useState<number | null>(null);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `scheduled:${task.id}`,
    data: { taskId: task.id },
    disabled: isReadOnly || resizingMinutes !== null,
  });

  if (!task.dueTime) return null;

  const taskStartMin = hhmmToMinutes(task.dueTime);
  const viewStartMin = startHour * 60;
  const viewEndMin = endHour * 60;
  const effectiveDuration = resizingMinutes ?? durationMinutes;
  const taskEndMin = taskStartMin + effectiveDuration;

  // Hide blocks completely outside the currently visible hour filter
  if (taskEndMin <= viewStartMin || taskStartMin >= viewEndMin) {
    return null;
  }

  const visibleStartMin = Math.max(viewStartMin, taskStartMin);
  const visibleEndMin = Math.min(viewEndMin, taskEndMin);
  const topPx = ((visibleStartMin - viewStartMin) / 30) * SLOT_HEIGHT_PX;
  const heightPx = Math.max(26, ((visibleEndMin - visibleStartMin) / 30) * SLOT_HEIGHT_PX - 2);
  const endHHMM = addMinutesToHHMM(task.dueTime, effectiveDuration);

  const adjustDuration = async (delta: number) => {
    if (isReadOnly) return;
    const next = Math.max(15, Math.min(480, durationMinutes + delta));
    await updateTask(task.id, { estimatedMinutes: next });
  };

  const handleResizePointerDown = (e: React.PointerEvent) => {
    if (isReadOnly) return;
    e.stopPropagation();
    e.preventDefault();

    const startY = e.clientY;
    const baseMinutes = durationMinutes;
    let latestMinutes = baseMinutes;
    const maxAllowedForDay = Math.max(30, 24 * 60 - taskStartMin);

    setResizingMinutes(baseMinutes);

    const onPointerMove = (moveEvent: PointerEvent) => {
      const deltaY = moveEvent.clientY - startY;
      const stepDelta = Math.round(deltaY / SLOT_HEIGHT_PX) * 30;
      const next = Math.max(30, Math.min(maxAllowedForDay, baseMinutes + stepDelta));
      latestMinutes = next;
      setResizingMinutes(next);
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      setResizingMinutes(null);
      if (latestMinutes !== baseMinutes) {
        void updateTask(task.id, { estimatedMinutes: latestMinutes });
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  };

  return (
    <div
      ref={setNodeRef}
      style={{
        top: topPx,
        height: heightPx,
        borderLeftColor: project?.color ?? PRIORITY_CONFIG[task.priority].color,
      }}
      {...(isReadOnly ? {} : attributes)}
      {...(isReadOnly ? {} : listeners)}
      onClick={() => {
        if (resizingMinutes !== null) return;
        onOpenDetail(task);
      }}
      className={`group absolute right-1 left-1 z-10 flex flex-col justify-between overflow-hidden rounded-lg border border-[#E5E5E5] border-l-4 bg-white/95 px-2 pt-1 pb-1.5 text-[11px] shadow-xs transition-shadow hover:z-20 hover:shadow-md dark:border-[#3A3A3A] dark:bg-[#2A2A2A]/95 ${
        task.isCompleted ? 'opacity-70' : ''
      } ${isReadOnly ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'} ${
        isDragging ? 'opacity-35' : ''
      } ${resizingMinutes !== null ? 'z-30 ring-2 ring-[#DC4C3E]/50' : ''}`}
    >
      <div className="flex items-start gap-1.5">
        <div className="mt-0.5 shrink-0">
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
            className={`truncate font-semibold ${
              task.isCompleted
                ? 'text-[#888888] line-through dark:text-[#777777]'
                : 'text-[#202020] dark:text-[#EDEDED]'
            }`}
          >
            {task.title}
          </div>
          <div className="text-[10px] text-[#666666] dark:text-[#AAAAAA]">
            {task.dueTime} – {endHHMM} · {formatDurationMinutes(effectiveDuration)}
          </div>
        </div>

        {!isReadOnly && (
          <div
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="hidden shrink-0 items-center gap-0.5 group-hover:flex"
          >
            <button
              type="button"
              onClick={() => void adjustDuration(-15)}
              title="Riduci 15m"
              className="rounded p-0.5 text-[#777777] hover:bg-[#EFEFEF] dark:hover:bg-[#3A3A3A]"
            >
              <Minus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => void adjustDuration(15)}
              title="Aggiungi 15m"
              className="rounded p-0.5 text-[#777777] hover:bg-[#EFEFEF] dark:hover:bg-[#3A3A3A]"
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => void updateTask(task.id, { dueTime: null })}
              title="Rimuovi orario"
              className="rounded p-0.5 text-[#777777] hover:bg-red-50 hover:text-[#D1453B] dark:hover:bg-red-950/30"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {/* Bottom resize handle (30-min steps) */}
      {!isReadOnly && (
        <div
          onPointerDown={handleResizePointerDown}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          title="Trascina per ridimensionare (step 30m)"
          className="absolute right-0 bottom-0 left-0 flex h-2.5 cursor-ns-resize items-center justify-center opacity-0 transition-opacity group-hover:opacity-100"
        >
          <span className="h-0.5 w-8 rounded-full bg-[#BBBBBB] dark:bg-[#666666]" />
        </div>
      )}
    </div>
  );
};

export const CalendarView: React.FC<CalendarViewProps> = ({
  tasks,
  projects,
  subtaskStatsByParent,
  onToggleComplete,
  onOpenDetail,
  onQuickAddAtSlot,
}) => {
  const { showToast } = useToast();
  const todayISO = getTodayISO();
  const [mode, setMode] = useState<'week' | 'day'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'day' : 'week'
  );
  const [anchorDate, setAnchorDate] = useState(todayISO);
  const [hourRange, setHourRange] = useState<HourRange>(loadHourRange);

  const [backlogFilter, setBacklogFilter] = useState<'unscheduled' | 'all'>('unscheduled');
  const [backlogQuery, setBacklogQuery] = useState('');
  const [backlogProjectId, setBacklogProjectId] = useState<string>('all');
  const [backlogPriority, setBacklogPriority] = useState<Priority | 0>(0);
  const [mobileBacklogOpen, setMobileBacklogOpen] = useState(false);

  const [activeDragTaskId, setActiveDragTaskId] = useState<string | null>(null);
  const timeGridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = timeGridRef.current;
    if (!el) return;
    const nowHour = new Date().getHours();
    const targetHour = Math.max(hourRange.startHour, Math.min(hourRange.endHour - 2, nowHour >= 7 ? nowHour - 1 : 8));
    const offsetSlots = (targetHour - hourRange.startHour) * 2;
    el.scrollTop = Math.max(0, offsetSlots * SLOT_HEIGHT_PX);
  }, [hourRange.endHour, hourRange.startHour]);

  useEffect(() => {
    try {
      localStorage.setItem(HOURS_STORAGE_KEY, JSON.stringify(hourRange));
    } catch {
      // Ignore storage errors
    }
  }, [hourRange]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } })
  );

  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const slots = useMemo(() => {
    const arr: Array<{ hhmm: string; hour: number; minute: number }> = [];
    for (let h = hourRange.startHour; h < hourRange.endHour; h++) {
      arr.push({ hhmm: `${String(h).padStart(2, '0')}:00`, hour: h, minute: 0 });
      arr.push({ hhmm: `${String(h).padStart(2, '0')}:30`, hour: h, minute: 30 });
    }
    return arr;
  }, [hourRange]);

  const visibleDays = useMemo(() => {
    if (mode === 'day') return [anchorDate];
    const monday = getMondayISO(anchorDate);
    return Array.from({ length: 7 }, (_, i) => addDaysISO(monday, i));
  }, [anchorDate, mode]);

  const topTasks = useMemo(() => tasks.filter((t) => t.parentId === null), [tasks]);
  const activeTopTasks = useMemo(() => topTasks.filter((t) => !t.isCompleted), [topTasks]);

  const getEstimatedMinutes = (task: Task) => {
    const stats = subtaskStatsByParent.get(task.id);
    const incompleteSubs = stats ? Math.max(0, stats.total - stats.completed) : 0;
    return estimateTaskDurationMinutes(task, incompleteSubs);
  };

  const backlogTasks = useMemo(() => {
    const q = backlogQuery.trim().toLowerCase();
    const filtered = activeTopTasks.filter((t) => {
      if (backlogFilter === 'unscheduled' && t.dueTime) return false;
      if (backlogProjectId !== 'all' && t.projectId !== backlogProjectId) return false;
      if (backlogPriority !== 0 && t.priority !== backlogPriority) return false;
      if (q && !t.title.toLowerCase().includes(q) && !t.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    return [...filtered].sort(
      (a, b) => a.priority - b.priority || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')
    );
  }, [activeTopTasks, backlogFilter, backlogPriority, backlogProjectId, backlogQuery]);

  // Include BOTH active and completed scheduled tasks so completed ones stay checked & visible!
  const scheduledByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const d of visibleDays) map.set(d, []);
    for (const t of topTasks) {
      if (!t.dueDate || !t.dueTime) continue;
      if (map.has(t.dueDate)) {
        map.get(t.dueDate)!.push(t);
      }
    }
    return map;
  }, [topTasks, visibleDays]);

  const handleDragStart = (event: DragStartEvent) => {
    const taskId = event.active.data.current?.taskId as string | undefined;
    if (taskId) setActiveDragTaskId(taskId);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveDragTaskId(null);
    const { active, over } = event;
    if (!over) return;

    const overId = String(over.id);
    if (!overId.startsWith('slot:')) return;
    const [isoDate, hhmm] = overId.slice(5).split('|');
    if (!isoDate || !hhmm) return;

    const taskId = active.data.current?.taskId as string | undefined;
    if (!taskId) return;
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;

    const proj = projectsById.get(task.projectId);
    if (proj?.shareRole === 'viewer') return;

    const estimated = getEstimatedMinutes(task);
    await updateTask(task.id, {
      dueDate: isoDate,
      dueTime: hhmm,
      estimatedMinutes: estimated,
    });
    showToast({
      message: `Pianificata per ${parseISODate(isoDate).toLocaleDateString('it-IT', {
        weekday: 'short',
        day: 'numeric',
      })} alle ${hhmm} (${formatDurationMinutes(estimated)})`,
    });
  };

  const navigatePeriod = (dir: -1 | 1) => {
    setAnchorDate((prev) => addDaysISO(prev, dir * (mode === 'week' ? 7 : 1)));
  };

  const now = new Date();
  const nowMinutesFromStart =
    now.getHours() * 60 + now.getMinutes() - hourRange.startHour * 60;
  const showNowLine =
    nowMinutesFromStart >= 0 &&
    nowMinutesFromStart <= (hourRange.endHour - hourRange.startHour) * 60;
  const nowTopPx = (nowMinutesFromStart / 30) * SLOT_HEIGHT_PX;

  const activeDragTask = activeDragTaskId
    ? tasks.find((t) => t.id === activeDragTaskId) ?? null
    : null;

  const headerRangeLabel = useMemo(() => {
    if (mode === 'day') {
      return parseISODate(anchorDate).toLocaleDateString('it-IT', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      });
    }
    const first = parseISODate(visibleDays[0]);
    const last = parseISODate(visibleDays[visibleDays.length - 1]);
    return `${first.getDate()} ${first.toLocaleDateString('it-IT', { month: 'short' })} – ${last.getDate()} ${last.toLocaleDateString('it-IT', { month: 'short', year: 'numeric' })}`;
  }, [anchorDate, mode, visibleDays]);

  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div className="flex h-full flex-col overflow-hidden">
        {/* Top toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEEEEE] px-4 py-3 sm:px-6 dark:border-[#2F2F2F]">
          <div className="flex items-center gap-2.5">
            <CalendarRange className="hidden h-5 w-5 text-[#DC4C3E] md:block" />
            <div>
              <h1 className="hidden text-lg font-bold tracking-tight md:block">
                Calendario Time-Blocking
              </h1>
              <p className="text-xs font-medium capitalize text-[#666666] dark:text-[#AAAAAA]">
                {headerRangeLabel}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Persistent visible hours filter */}
            <div className="inline-flex items-center gap-1 rounded-lg border border-[#E5E5E5] bg-[#FCFAF8] px-2 py-1 text-[11px] dark:border-[#333333] dark:bg-[#262626]">
              <Clock className="h-3 w-3 text-[#777777]" />
              <select
                aria-label="Ora inizio"
                value={hourRange.startHour}
                onChange={(e) => {
                  const s = Number(e.target.value);
                  setHourRange((prev) => ({
                    startHour: s,
                    endHour: Math.max(s + 1, prev.endHour),
                  }));
                }}
                className="bg-transparent font-medium outline-none dark:bg-[#262626]"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, '0')}:00
                  </option>
                ))}
              </select>
              <span className="text-[#888888]">–</span>
              <select
                aria-label="Ora fine"
                value={hourRange.endHour}
                onChange={(e) => {
                  const end = Number(e.target.value);
                  setHourRange((prev) => ({
                    startHour: Math.min(prev.startHour, end - 1),
                    endHour: end,
                  }));
                }}
                className="bg-transparent font-medium outline-none dark:bg-[#262626]"
              >
                {Array.from({ length: 24 }, (_, idx) => {
                  const h = idx + 1;
                  return (
                    <option key={h} value={h}>
                      {h === 24 ? '23:59' : `${String(h).padStart(2, '0')}:00`}
                    </option>
                  );
                })}
              </select>
              <button
                type="button"
                onClick={() => setHourRange({ startHour: 0, endHour: 24 })}
                className={`ml-1 rounded px-1.5 py-0.5 font-semibold ${
                  hourRange.startHour === 0 && hourRange.endHour === 24
                    ? 'bg-[#DC4C3E]/15 text-[#DC4C3E]'
                    : 'text-[#777777] hover:bg-black/5'
                }`}
              >
                24h
              </button>
              <button
                type="button"
                onClick={() => setHourRange({ startHour: 8, endHour: 20 })}
                className={`rounded px-1.5 py-0.5 font-semibold ${
                  hourRange.startHour === 8 && hourRange.endHour === 20
                    ? 'bg-[#DC4C3E]/15 text-[#DC4C3E]'
                    : 'text-[#777777] hover:bg-black/5'
                }`}
              >
                8–20
              </button>
            </div>

            <div className="inline-flex items-center rounded-lg border border-[#E5E5E5] bg-white dark:border-[#333333] dark:bg-[#262626]">
              <button
                type="button"
                onClick={() => navigatePeriod(-1)}
                className="p-1.5 text-[#555555] hover:bg-[#F5F5F5] dark:text-[#CCCCCC] dark:hover:bg-[#333333]"
                aria-label="Periodo precedente"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setAnchorDate(todayISO)}
                className="px-2.5 py-1 text-xs font-semibold hover:bg-[#F5F5F5] dark:hover:bg-[#333333]"
              >
                Oggi
              </button>
              <button
                type="button"
                onClick={() => navigatePeriod(1)}
                className="p-1.5 text-[#555555] hover:bg-[#F5F5F5] dark:text-[#CCCCCC] dark:hover:bg-[#333333]"
                aria-label="Periodo successivo"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="inline-flex rounded-lg border border-[#E5E5E5] bg-[#FCFAF8] p-0.5 text-xs dark:border-[#333333] dark:bg-[#262626]">
              <button
                type="button"
                onClick={() => setMode('day')}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  mode === 'day'
                    ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-white'
                    : 'text-[#666666] dark:text-[#AAAAAA]'
                }`}
              >
                Giorno
              </button>
              <button
                type="button"
                onClick={() => setMode('week')}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  mode === 'week'
                    ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-white'
                    : 'text-[#666666] dark:text-[#AAAAAA]'
                }`}
              >
                Settimana
              </button>
            </div>
          </div>
        </div>

        {/* Main layout: backlog + hourly grid */}
        <div className="flex flex-1 flex-col overflow-hidden lg:flex-row">
          {/* Backlog panel with search & filters (collapsible on mobile/tablet) */}
          <aside
            className={`flex shrink-0 flex-col border-b border-[#EEEEEE] bg-[#FCFAF8] lg:max-h-none lg:w-76 lg:border-r lg:border-b-0 dark:border-[#2F2F2F] dark:bg-[#232323] ${
              mobileBacklogOpen ? 'max-h-[270px]' : ''
            }`}
          >
            <button
              type="button"
              onClick={() => setMobileBacklogOpen((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left lg:hidden"
            >
              <span className="text-xs font-bold">Da pianificare ({backlogTasks.length})</span>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#DC4C3E]">
                {mobileBacklogOpen ? 'Nascondi' : 'Mostra'}
                {mobileBacklogOpen ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </span>
            </button>

            <div
              className={`${
                mobileBacklogOpen ? 'flex' : 'hidden'
              } min-h-0 flex-1 flex-col border-t border-[#EEEEEE] lg:flex lg:border-t-0 dark:border-[#2F2F2F]`}
            >
              <div className="space-y-2 border-b border-[#EEEEEE] px-3.5 py-2.5 dark:border-[#2F2F2F]">
                <div className="flex items-center justify-between">
                  <span className="hidden text-xs font-bold lg:inline">
                    Da pianificare ({backlogTasks.length})
                  </span>
                  <div className="inline-flex rounded-md bg-[#EFECE7] p-0.5 text-[11px] dark:bg-[#303030]">
                    <button
                      type="button"
                      onClick={() => setBacklogFilter('unscheduled')}
                      className={`rounded px-2 py-0.5 font-medium ${
                        backlogFilter === 'unscheduled'
                          ? 'bg-white text-[#202020] shadow-2xs dark:bg-[#1E1E1E] dark:text-white'
                          : 'text-[#666666] dark:text-[#AAAAAA]'
                      }`}
                    >
                      Senza orario
                    </button>
                    <button
                      type="button"
                      onClick={() => setBacklogFilter('all')}
                      className={`rounded px-2 py-0.5 font-medium ${
                        backlogFilter === 'all'
                          ? 'bg-white text-[#202020] shadow-2xs dark:bg-[#1E1E1E] dark:text-white'
                          : 'text-[#666666] dark:text-[#AAAAAA]'
                      }`}
                    >
                      Tutte
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#888888]" />
                  <input
                    type="text"
                    value={backlogQuery}
                    onChange={(e) => setBacklogQuery(e.target.value)}
                    placeholder="Filtra per testo..."
                    className="w-full rounded-lg border border-[#E0E0E0] bg-white py-1.5 pr-2 pl-8 text-xs outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={backlogProjectId}
                    onChange={(e) => setBacklogProjectId(e.target.value)}
                    className="rounded-lg border border-[#E0E0E0] bg-white px-2 py-1 text-[11px] outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  >
                    <option value="all">Tutti i progetti</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={backlogPriority}
                    onChange={(e) => setBacklogPriority(Number(e.target.value) as Priority | 0)}
                    className="rounded-lg border border-[#E0E0E0] bg-white px-2 py-1 text-[11px] outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  >
                    <option value={0}>Tutte le priorità</option>
                    <option value={1}>Priorità 1</option>
                    <option value={2}>Priorità 2</option>
                    <option value={3}>Priorità 3</option>
                    <option value={4}>Priorità 4</option>
                  </select>
                </div>
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto overscroll-contain p-3">
                {backlogTasks.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[#888888]">
                    Nessuna attività da mostrare con questi filtri.
                  </p>
                ) : (
                  backlogTasks.map((t) => (
                    <DraggableBacklogCard
                      key={t.id}
                      task={t}
                      project={projectsById.get(t.projectId)}
                      estimatedMinutes={getEstimatedMinutes(t)}
                      onOpenDetail={onOpenDetail}
                    />
                  ))
                )}
              </div>
            </div>
          </aside>

          {/* Time grid */}
          <div ref={timeGridRef} className="flex-1 overflow-auto overscroll-contain">
            <div className={mode === 'week' ? 'min-w-[720px]' : 'w-full'}>
              {/* Day headers */}
              <div
                className="sticky top-0 z-20 grid border-b border-[#EEEEEE] bg-white/95 backdrop-blur-xs dark:border-[#2F2F2F] dark:bg-[#1E1E1E]/95"
                style={{
                  gridTemplateColumns: `56px repeat(${visibleDays.length}, minmax(0, 1fr))`,
                }}
              >
                <div className="border-r border-[#EEEEEE] dark:border-[#2F2F2F]" />
                {visibleDays.map((iso) => {
                  const d = parseISODate(iso);
                  const isToday = iso === todayISO;
                  return (
                    <div
                      key={iso}
                      className={`border-r border-[#EEEEEE] px-2 py-2 text-center last:border-r-0 dark:border-[#2F2F2F] ${
                        isToday ? 'bg-[#DC4C3E]/5' : ''
                      }`}
                    >
                      <div className="text-[10px] font-semibold uppercase text-[#777777] dark:text-[#999999]">
                        {getWeekdayShort(iso)}
                      </div>
                      <div
                        className={`mt-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                          isToday ? 'bg-[#DC4C3E] text-white' : ''
                        }`}
                      >
                        {d.getDate()}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Slots + blocks */}
              <div
                className="relative grid"
                style={{
                  gridTemplateColumns: `56px repeat(${visibleDays.length}, minmax(0, 1fr))`,
                }}
              >
                {/* Hour labels column */}
                <div className="border-r border-[#EEEEEE] bg-[#FCFAF8] dark:border-[#2F2F2F] dark:bg-[#212121]">
                  {slots.map((s) => (
                    <div
                      key={s.hhmm}
                      style={{ height: SLOT_HEIGHT_PX }}
                      className="pr-2 text-right text-[10px] font-medium text-[#888888]"
                    >
                      {s.minute === 0 ? s.hhmm : ''}
                    </div>
                  ))}
                </div>

                {/* Day columns */}
                {visibleDays.map((iso) => {
                  const dayTasks = scheduledByDay.get(iso) ?? [];
                  const isToday = iso === todayISO;
                  return (
                    <div
                      key={iso}
                      className={`relative border-r border-[#EEEEEE] last:border-r-0 dark:border-[#2F2F2F] ${
                        isToday ? 'bg-[#DC4C3E]/[0.02]' : ''
                      }`}
                    >
                      {slots.map((s) => (
                        <DroppableTimeSlot
                          key={s.hhmm}
                          isoDate={iso}
                          hhmm={s.hhmm}
                          isHourStart={s.minute === 0}
                          onSelectEmptySlot={onQuickAddAtSlot}
                        />
                      ))}

                      {isToday && showNowLine && (
                        <div
                          style={{ top: nowTopPx }}
                          className="pointer-events-none absolute right-0 left-0 z-20 flex items-center"
                        >
                          <span className="-ml-1 h-2 w-2 rounded-full bg-[#DC4C3E]" />
                          <div className="h-[1.5px] flex-1 bg-[#DC4C3E]" />
                        </div>
                      )}

                      {dayTasks.map((t) => (
                        <ScheduledBlock
                          key={t.id}
                          task={t}
                          project={projectsById.get(t.projectId)}
                          durationMinutes={getEstimatedMinutes(t)}
                          startHour={hourRange.startHour}
                          endHour={hourRange.endHour}
                          onToggleComplete={onToggleComplete}
                          onOpenDetail={onOpenDetail}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      <DragOverlay>
        {activeDragTask ? (
          <div className="w-56 rounded-xl border border-[#DC4C3E] bg-white p-2.5 text-xs shadow-xl dark:bg-[#262626]">
            <div className="truncate font-semibold">{activeDragTask.title}</div>
            <div className="mt-0.5 text-[11px] text-[#777777]">
              Durata stimata: {formatDurationMinutes(getEstimatedMinutes(activeDragTask))}
            </div>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
};
