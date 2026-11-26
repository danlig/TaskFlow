import React, { useMemo, useState } from 'react';
import { CalendarCheck2, Check, CheckCircle2, Flame, Plus, Timer } from 'lucide-react';
import { usePomodoro } from '../context/PomodoroContext';
import { stepHabitCheckIn } from '../db/database';
import {
  INBOX_PROJECT_ID,
  type Habit,
  type HabitCheckIn,
  type HabitTimeOfDay,
  type Label,
  type Project,
  type Section,
  type Task,
} from '../types/todo';
import { getTodayISO, isOverdue } from '../utils/dateUtils';
import { isHabitScheduledForDate } from '../utils/habitStats';
import { InlineTaskEditor, type TaskComposerValues } from './InlineTaskEditor';
import { TaskItem } from './TaskItem';

interface TodayViewProps {
  tasks: Task[];
  projects: Project[];
  sections: Section[];
  labels: Label[];
  habits: Habit[];
  habitCheckIns: HabitCheckIn[];
  subtaskStatsByParent: Map<string, { total: number; completed: number }>;
  onCreateTask: (values: TaskComposerValues) => Promise<void>;
  onUpdateTask: (id: string, values: TaskComposerValues) => Promise<void>;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onDeleteTask: (task: Task) => void;
  onRescheduleOverdue: (taskIds: string[]) => Promise<void>;
  onOpenHabitDetail: (habit: Habit) => void;
  onOpenHabitNote: (habit: Habit, date: string, currentNote: string) => void;
}

const TIME_ORDER: Record<HabitTimeOfDay, number> = {
  morning: 0,
  afternoon: 1,
  evening: 2,
  anytime: 3,
};

const TIME_LABELS: Record<HabitTimeOfDay, string> = {
  morning: 'Mattina',
  afternoon: 'Pomeriggio',
  evening: 'Sera',
  anytime: 'Qualsiasi momento',
};

export const TodayView: React.FC<TodayViewProps> = ({
  tasks,
  projects,
  sections,
  labels,
  habits,
  habitCheckIns,
  subtaskStatsByParent,
  onCreateTask,
  onUpdateTask,
  onToggleComplete,
  onOpenDetail,
  onDeleteTask,
  onRescheduleOverdue,
  onOpenHabitDetail,
  onOpenHabitNote,
}) => {
  const { startForHabit } = usePomodoro();
  const [adding, setAdding] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [overdueCollapsed, setOverdueCollapsed] = useState(false);
  const [habitsCollapsed, setHabitsCollapsed] = useState(false);

  const todayISO = getTodayISO();
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const todayHabits = useMemo(
    () =>
      habits
        .filter((h) => !h.archived && isHabitScheduledForDate(h, todayISO))
        .sort((a, b) => TIME_ORDER[a.timeOfDay] - TIME_ORDER[b.timeOfDay] || a.order - b.order),
    [habits, todayISO]
  );

  const todayCheckInsByHabit = useMemo(() => {
    const map = new Map<string, HabitCheckIn>();
    for (const c of habitCheckIns) {
      if (c.date === todayISO) map.set(c.habitId, c);
    }
    return map;
  }, [habitCheckIns, todayISO]);

  const completedHabitsToday = useMemo(
    () => todayHabits.filter((h) => todayCheckInsByHabit.get(h.id)?.completed).length,
    [todayCheckInsByHabit, todayHabits]
  );

  const { overdueTasks, todayTasks } = useMemo(() => {
    const active = tasks.filter((t) => !t.isCompleted && t.parentId === null);
    const overdue: Task[] = [];
    const today: Task[] = [];

    for (const t of active) {
      if (!t.dueDate) continue;
      if (t.dueDate < todayISO || (t.dueDate === todayISO && isOverdue(t.dueDate, t.dueTime))) {
        if (t.dueDate < todayISO) {
          overdue.push(t);
        } else {
          today.push(t);
        }
      } else if (t.dueDate === todayISO) {
        today.push(t);
      }
    }

    overdue.sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || a.priority - b.priority);
    today.sort((a, b) => a.priority - b.priority || (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99') || a.order - b.order);

    return { overdueTasks: overdue, todayTasks: today };
  }, [tasks, todayISO]);

  const totalCount = overdueTasks.length + todayTasks.length;

  const renderTask = (task: Task) =>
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
    );

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-3 pb-6 sm:px-8 sm:py-6">
      <div className="mb-5 sm:mb-6">
        <h1 className="hidden text-2xl font-bold tracking-tight md:block">Oggi</h1>
        <div className="flex items-center gap-1.5 text-xs text-[#777777] md:mt-1 dark:text-[#999999]">
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>{totalCount} attività</span>
        </div>
      </div>

      {/* Abitudini di oggi */}
      {todayHabits.length > 0 && (
        <section className="mb-7">
          <div className="mb-2.5 flex items-center justify-between border-b border-[#EEEEEE] pb-1.5 dark:border-[#2F2F2F]">
            <button
              type="button"
              onClick={() => setHabitsCollapsed((c) => !c)}
              className="flex items-center gap-2 text-sm font-bold text-[#202020] dark:text-[#EDEDED]"
            >
              <span>{habitsCollapsed ? '▸' : '▾'}</span>
              <Flame className="h-4 w-4 text-[#EB8909]" />
              <span>Abitudini di oggi</span>
              <span className="text-xs font-normal text-[#777777]">
                ({completedHabitsToday}/{todayHabits.length})
              </span>
            </button>
          </div>

          {!habitsCollapsed && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {todayHabits.map((habit) => {
                const checkIn = todayCheckInsByHabit.get(habit.id);
                const val = checkIn?.value ?? 0;
                const completed = Boolean(checkIn?.completed);
                const ratio =
                  habit.goalType === 'binary'
                    ? completed
                      ? 1
                      : 0
                    : Math.min(1, val / Math.max(1, habit.targetValue));
                const radius = 15;
                const circumference = 2 * Math.PI * radius;
                const dashOffset = circumference * (1 - ratio);

                return (
                  <div
                    key={habit.id}
                    className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 transition-colors ${
                      completed
                        ? 'border-[#058527]/30 bg-[#058527]/[0.04] dark:border-[#4BB543]/30 dark:bg-[#4BB543]/[0.06]'
                        : 'border-[#EEEEEE] bg-white hover:border-[#DDDDDD] dark:border-[#2F2F2F] dark:bg-[#232323] dark:hover:border-[#3D3D3D]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await stepHabitCheckIn(habit, todayISO);
                          if (res.justCompleted && habit.autoLog) {
                            onOpenHabitNote(habit, todayISO, res.checkIn.note);
                          }
                        }}
                        title={
                          habit.goalType === 'quantitative'
                            ? `+${habit.stepValue} ${habit.unit}`
                            : completed
                              ? 'Completata'
                              : 'Segna completata'
                        }
                        className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
                      >
                        <svg className="h-10 w-10 -rotate-90" viewBox="0 0 38 38">
                          <circle
                            cx="19"
                            cy="19"
                            r={radius}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="3"
                            className="text-[#EAEAEA] dark:text-[#333333]"
                          />
                          <circle
                            cx="19"
                            cy="19"
                            r={radius}
                            fill="none"
                            stroke={habit.color}
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeDasharray={circumference}
                            strokeDashoffset={dashOffset}
                            className="transition-all duration-300"
                          />
                        </svg>
                        <span className="absolute text-sm">
                          {completed ? (
                            <Check className="h-4 w-4" style={{ color: habit.color }} strokeWidth={3} />
                          ) : (
                            habit.icon
                          )}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenHabitDetail(habit)}
                        className="min-w-0 text-left"
                      >
                        <div
                          className={`truncate text-sm font-semibold ${
                            completed
                              ? 'text-[#666666] line-through dark:text-[#999999]'
                              : 'text-[#202020] dark:text-[#EDEDED]'
                          }`}
                        >
                          {habit.name}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[#777777] dark:text-[#999999]">
                          <span>{TIME_LABELS[habit.timeOfDay]}</span>
                          {habit.goalType === 'quantitative' && (
                            <span className="font-semibold" style={{ color: habit.color }}>
                              · {val}/{habit.targetValue} {habit.unit}
                            </span>
                          )}
                        </div>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => startForHabit(habit.id, habit.pomodoroMinutes ?? undefined)}
                      title="Avvia Pomodoro per questa abitudine"
                      className="shrink-0 rounded-lg p-1.5 text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]"
                    >
                      <Timer className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Sezione Scadute */}
      {overdueTasks.length > 0 && (
        <section className="mb-7">
          <div className="mb-2 flex items-center justify-between border-b border-[#EEEEEE] pb-1.5 dark:border-[#2F2F2F]">
            <button
              type="button"
              onClick={() => setOverdueCollapsed((c) => !c)}
              className="flex items-center gap-2 text-sm font-bold text-[#202020] dark:text-[#EDEDED]"
            >
              <span>{overdueCollapsed ? '▸' : '▾'}</span>
              <span>Scadute</span>
              <span className="text-xs font-normal text-[#D1453B]">({overdueTasks.length})</span>
            </button>

            <button
              type="button"
              onClick={() => onRescheduleOverdue(overdueTasks.map((t) => t.id))}
              className="rounded-md px-2 py-1 text-xs font-semibold text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]"
            >
              Riprogramma a oggi
            </button>
          </div>

          {!overdueCollapsed && <div>{overdueTasks.map(renderTask)}</div>}
        </section>
      )}

      {/* Sezione di Oggi */}
      <section>
        {overdueTasks.length > 0 && (
          <h2 className="mb-2 border-b border-[#EEEEEE] pb-1.5 text-sm font-bold dark:border-[#2F2F2F]">
            Oggi
          </h2>
        )}

        <div>{todayTasks.map(renderTask)}</div>

        <div className="mt-3 hidden md:block">
          {adding ? (
            <InlineTaskEditor
              projects={projects}
              sections={sections}
              labels={labels}
              defaultProjectId={INBOX_PROJECT_ID}
              defaultDueDate={todayISO}
              onSubmit={async (values) => {
                await onCreateTask(values);
                setAdding(false);
              }}
              onCancel={() => setAdding(false)}
            />
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="group flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-[#777777] transition-colors hover:text-[#DC4C3E] dark:text-[#999999]"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full text-[#DC4C3E] group-hover:bg-[#DC4C3E] group-hover:text-white">
                <Plus className="h-4 w-4" />
              </span>
              <span>Aggiungi attività per oggi</span>
            </button>
          )}
        </div>
      </section>

      {totalCount === 0 && !adding && (
        <div className="mt-12 flex flex-col items-center justify-center text-center">
          <CalendarCheck2 className="mb-3 h-12 w-12 text-[#058527]/50" />
          <p className="text-sm font-semibold">Tutto fatto per oggi!</p>
          <p className="mt-1 max-w-xs text-xs text-[#777777] dark:text-[#999999]">
            Goditi la giornata o pianifica le prossime attività.
          </p>
        </div>
      )}
    </div>
  );
};
