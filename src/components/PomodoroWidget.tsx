import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Check,
  CheckCircle2,
  Coffee,
  Flame,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Search,
  SkipForward,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { usePomodoro, type PomodoroPhase } from '../context/PomodoroContext';
import { db, updateSettings } from '../db/database';
import { PRIORITY_CONFIG, type Habit, type Priority, type Project, type Task } from '../types/todo';
import { playPomodoroCompleteSound, setSoundEnabledCache, unlockAudio } from '../utils/soundEffects';
import { BottomSheet } from './BottomSheet';

interface PomodoroWidgetProps {
  tasks: Task[];
  projects: Project[];
  habits: Habit[];
  onToggleComplete: (task: Task) => void;
}

export function formatTimerMMSS(totalSeconds: number): string {
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function parseCustomTimeInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    if (parts.length !== 2) return null;
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (!Number.isInteger(mins) || !Number.isInteger(secs) || mins < 0 || secs < 0 || secs >= 60) {
      return null;
    }
    const total = mins * 60 + secs;
    return total >= 10 ? total : null;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 60);
}

export const PomodoroWidget: React.FC<PomodoroWidgetProps> = ({
  tasks,
  projects,
  habits,
  onToggleComplete,
}) => {
  const {
    phase,
    secondsLeft,
    isRunning,
    taskId,
    habitId,
    completedPomodoros,
    durations,
    panelOpen,
    setPanelOpen,
    setTaskId,
    setHabitId,
    start,
    pause,
    reset,
    dismiss,
    skipPhase,
    setPhase,
    setDurations,
    setCustomSeconds,
  } = usePomodoro();

  const [editingTime, setEditingTime] = useState(false);
  const [timeInput, setTimeInput] = useState('');
  const [linkMode, setLinkMode] = useState<'task' | 'habit'>('task');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterProjectId, setFilterProjectId] = useState<string>('all');
  const [filterPriority, setFilterPriority] = useState<Priority | 0>(0);
  const settings = useLiveQuery(() => db.settings.get('default'), []);
  const soundEnabled = settings?.soundEnabled !== false;

  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const activeTasks = useMemo(
    () => tasks.filter((t) => !t.isCompleted && t.parentId === null),
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeTasks.filter((t) => {
      if (filterProjectId !== 'all' && t.projectId !== filterProjectId) return false;
      if (filterPriority !== 0 && t.priority !== filterPriority) return false;
      if (q && !t.title.toLowerCase().includes(q) && !t.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [activeTasks, filterPriority, filterProjectId, searchQuery]);

  const linkedTask = taskId ? tasks.find((t) => t.id === taskId) ?? null : null;
  const linkedHabit = habitId ? habits.find((h) => h.id === habitId) ?? null : null;
  const activeHabits = useMemo(() => habits.filter((h) => !h.archived), [habits]);
  const totalPhaseSeconds = durations[phase] * 60;
  const progressPct =
    totalPhaseSeconds > 0
      ? Math.min(100, Math.max(0, ((totalPhaseSeconds - secondsLeft) / totalPhaseSeconds) * 100))
      : 0;

  const isDefaultIdle =
    !isRunning && phase === 'focus' && secondsLeft === durations.focus * 60 && !taskId && !habitId;

  const openTimeEditor = () => {
    setTimeInput(formatTimerMMSS(secondsLeft));
    setEditingTime(true);
  };

  const commitTimeEdit = () => {
    const parsed = parseCustomTimeInput(timeInput);
    if (parsed !== null) {
      setCustomSeconds(parsed);
    }
    setEditingTime(false);
  };

  const presetMinutes =
    phase === 'focus' ? [15, 25, 45, 60] : phase === 'shortBreak' ? [3, 5, 10] : [10, 15, 20, 30];

  return (
    <>
      {!panelOpen && !isDefaultIdle && (
        <div className="fixed right-4 bottom-[calc(148px+env(safe-area-inset-bottom))] z-30 flex items-center gap-2 rounded-full border border-[#E5E5E5] bg-white/95 py-1.5 pr-2 pl-3 shadow-lg backdrop-blur-md md:bottom-5 dark:border-[#3A3A3A] dark:bg-[#262626]/95">
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            className="flex items-center gap-2 text-left"
          >
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full text-white ${
                phase === 'focus' ? 'bg-[#DC4C3E]' : 'bg-[#058527]'
              }`}
            >
              {phase === 'focus' ? (
                <Flame className="h-3.5 w-3.5" />
              ) : (
                <Coffee className="h-3.5 w-3.5" />
              )}
            </span>
            <div>
              <div className="font-mono text-xs font-bold tabular-nums">
                {formatTimerMMSS(secondsLeft)}
              </div>
              {linkedTask && (
                <div className="max-w-[130px] truncate text-[10px] text-[#777777] dark:text-[#AAAAAA]">
                  {linkedTask.title}
                </div>
              )}
              {!linkedTask && linkedHabit && (
                <div className="max-w-[130px] truncate text-[10px] text-[#777777] dark:text-[#AAAAAA]">
                  {linkedHabit.icon} {linkedHabit.name}
                </div>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={isRunning ? pause : start}
            className="rounded-full bg-[#F3F2EF] p-1.5 text-[#202020] hover:bg-[#E5E3DE] dark:bg-[#333333] dark:text-[#EDEDED]"
            aria-label={isRunning ? 'Pausa Pomodoro' : 'Avvia Pomodoro'}
          >
            {isRunning ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={dismiss}
            className="rounded-full p-1.5 text-[#777777] hover:bg-[#F3F2EF] hover:text-[#202020] dark:text-[#AAAAAA] dark:hover:bg-[#333333] dark:hover:text-[#EDEDED]"
            aria-label="Chiudi e ripristina Pomodoro"
            title="Chiudi e ripristina"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <BottomSheet
        isOpen={panelOpen}
        onClose={() => setPanelOpen(false)}
        maxWidthClass="md:max-w-md"
        panelClassName="p-5 pt-0 md:pt-5"
      >
        <div className="max-h-[82dvh] overflow-y-auto pt-1 md:pt-0">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Timer className="h-5 w-5 text-[#DC4C3E]" />
              <h2 className="text-base font-bold">Pomodoro Timer</h2>
            </div>
            <div className="flex items-center gap-1.5">
              {completedPomodoros > 0 && (
                <span className="rounded-full bg-[#DC4C3E]/15 px-2 py-0.5 text-[11px] font-semibold text-[#DC4C3E] dark:text-[#FF7A6E]">
                  {completedPomodoros} completati
                </span>
              )}
              <button
                type="button"
                onClick={async () => {
                  const next = !soundEnabled;
                  setSoundEnabledCache(next);
                  await updateSettings({ soundEnabled: next });
                  if (next) {
                    unlockAudio();
                    playPomodoroCompleteSound('focus', true);
                  }
                }}
                title={soundEnabled ? 'Suoni timer attivi (tocca per disattivare)' : 'Suoni timer disattivati (tocca per attivare)'}
                aria-label={soundEnabled ? 'Disattiva suoni timer' : 'Attiva suoni timer'}
                className={`rounded-lg p-2 transition-colors md:p-1 ${
                  soundEnabled
                    ? 'text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]'
                    : 'text-[#888888] hover:bg-[#F2F2F2] dark:hover:bg-[#333333]'
                }`}
              >
                {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Phase selector */}
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#F3F2EF] p-1 text-xs dark:bg-[#2E2E2E]">
            {(
              [
                { id: 'focus', label: 'Focus' },
                { id: 'shortBreak', label: 'Pausa breve' },
                { id: 'longBreak', label: 'Pausa lunga' },
              ] as Array<{ id: PomodoroPhase; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setEditingTime(false);
                  setPhase(item.id);
                }}
                className={`rounded-lg py-1.5 font-semibold transition-colors ${
                  phase === item.id
                    ? 'bg-white text-[#202020] shadow-xs dark:bg-[#1E1E1E] dark:text-[#EDEDED]'
                    : 'text-[#666666] dark:text-[#AAAAAA]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Countdown display (click to customize!) */}
          <div className="my-4 rounded-2xl border border-[#EEEEEE] bg-[#FCFAF8] p-5 text-center dark:border-[#333333] dark:bg-[#1E1E1E]">
            {editingTime ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  commitTimeEdit();
                }}
                className="flex flex-col items-center gap-2"
              >
                <input
                  type="text"
                  autoFocus
                  value={timeInput}
                  onChange={(e) => setTimeInput(e.target.value)}
                  onBlur={commitTimeEdit}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setEditingTime(false);
                    }
                  }}
                  placeholder="MM:SS o minuti"
                  className="w-40 rounded-xl border border-[#DC4C3E] bg-white px-3 py-1.5 text-center font-mono text-3xl font-bold outline-none dark:bg-[#262626]"
                />
                <span className="text-[11px] text-[#777777]">
                  Inserisci MM:SS (es. 12:30) o minuti (es. 35) · Invio per salvare
                </span>
              </form>
            ) : (
              <button
                type="button"
                onClick={openTimeEditor}
                title="Clicca per modificare la durata"
                className="group inline-flex items-center justify-center gap-2 rounded-xl px-3 py-1 transition-colors hover:bg-black/5 dark:hover:bg-white/5"
              >
                <span className="font-mono text-5xl font-bold tracking-tight tabular-nums">
                  {formatTimerMMSS(secondsLeft)}
                </span>
                <Pencil className="h-4 w-4 text-[#999999] opacity-60 group-hover:text-[#DC4C3E] group-hover:opacity-100" />
              </button>
            )}

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#EAEAEA] dark:bg-[#333333]">
              <div
                className={`h-full transition-all duration-300 ${
                  phase === 'focus' ? 'bg-[#DC4C3E]' : 'bg-[#058527]'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={reset}
                title="Ripristina"
                className="rounded-xl border border-[#E0E0E0] bg-white p-2.5 text-[#555555] hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#CCCCCC]"
              >
                <RotateCcw className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={isRunning ? pause : start}
                className={`inline-flex min-w-[130px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white transition-colors ${
                  phase === 'focus'
                    ? 'bg-[#DC4C3E] hover:bg-[#C53727]'
                    : 'bg-[#058527] hover:bg-[#046B1E]'
                }`}
              >
                {isRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {isRunning ? 'Pausa' : 'Avvia'}
              </button>

              <button
                type="button"
                onClick={skipPhase}
                title="Passa alla fase successiva"
                className="rounded-xl border border-[#E0E0E0] bg-white p-2.5 text-[#555555] hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#CCCCCC]"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-xs">
              {presetMinutes.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setDurations({ ...durations, [phase]: mins })}
                  className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
                    durations[phase] === mins
                      ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                      : 'border-[#E0E0E0] text-[#666666] dark:border-[#3A3A3A] dark:text-[#AAAAAA]'
                  }`}
                >
                  {mins}m
                </button>
              ))}
              <button
                type="button"
                onClick={() => setDurations({ focus: 25, shortBreak: 5, longBreak: 15 })}
                className="rounded-lg px-2 py-0.5 text-[11px] font-medium text-[#888888] hover:text-[#202020] dark:hover:text-white"
              >
                Default
              </button>
            </div>
          </div>

          {/* Searchable & filterable task / habit selector */}
          <div className="space-y-2.5 rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-[#F3F2EF] p-0.5 text-[11px] dark:bg-[#2E2E2E]">
                <button
                  type="button"
                  onClick={() => setLinkMode('task')}
                  className={`rounded-md px-2 py-1 font-semibold ${
                    linkMode === 'task'
                      ? 'bg-white text-[#202020] shadow-2xs dark:bg-[#1E1E1E] dark:text-white'
                      : 'text-[#666666] dark:text-[#AAAAAA]'
                  }`}
                >
                  Attività
                </button>
                <button
                  type="button"
                  onClick={() => setLinkMode('habit')}
                  className={`rounded-md px-2 py-1 font-semibold ${
                    linkMode === 'habit'
                      ? 'bg-white text-[#202020] shadow-2xs dark:bg-[#1E1E1E] dark:text-white'
                      : 'text-[#666666] dark:text-[#AAAAAA]'
                  }`}
                >
                  Abitudini
                </button>
              </div>
              {linkedTask && (
                <div className="flex items-center gap-1.5">
                  {!linkedTask.isCompleted && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleComplete(linkedTask);
                        setTaskId(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#058527]/15 px-2 py-1 text-[11px] font-semibold text-[#058527] hover:bg-[#058527]/25 dark:text-[#4BB543]"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Completa
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTaskId(null)}
                    className="rounded-lg px-2 py-1 text-[11px] font-medium text-[#777777] hover:bg-[#F2F2F2] dark:hover:bg-[#333333]"
                  >
                    Scollega
                  </button>
                </div>
              )}
              {linkedHabit && (
                <button
                  type="button"
                  onClick={() => setHabitId(null)}
                  className="rounded-lg px-2 py-1 text-[11px] font-medium text-[#777777] hover:bg-[#F2F2F2] dark:hover:bg-[#333333]"
                >
                  Scollega
                </button>
              )}
            </div>

            {linkedTask && (
              <div className="rounded-lg border border-[#DC4C3E]/30 bg-[#DC4C3E]/5 px-2.5 py-2 text-xs font-semibold text-[#202020] dark:text-[#EDEDED]">
                {linkedTask.title}
              </div>
            )}

            {linkedHabit && (
              <div className="rounded-lg border border-[#EB8909]/40 bg-[#EB8909]/10 px-2.5 py-2 text-xs font-semibold text-[#202020] dark:text-[#EDEDED]">
                {linkedHabit.icon} {linkedHabit.name} (completerà l&apos;abitudine a fine focus)
              </div>
            )}

            {linkMode === 'habit' ? (
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {activeHabits.length === 0 ? (
                  <div className="py-2 text-center text-[11px] text-[#888888]">
                    Nessuna abitudine attiva.
                  </div>
                ) : (
                  activeHabits.map((h) => {
                    const selected = h.id === habitId;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => setHabitId(selected ? null : h.id)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                          selected
                            ? 'bg-[#EB8909]/15 font-semibold text-[#AD6200] dark:text-[#FFB84D]'
                            : 'hover:bg-[#F5F4F1] dark:hover:bg-[#303030]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span>{h.icon}</span>
                          <span className="truncate">{h.name}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {h.pomodoroMinutes && (
                            <span className="text-[10px] text-[#888888]">{h.pomodoroMinutes}m</span>
                          )}
                          {selected && <Check className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  <div className="relative min-w-[140px] flex-1">
                    <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#888888]" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cerca attività..."
                      className="w-full rounded-lg border border-[#E0E0E0] bg-white py-1.5 pr-2 pl-8 text-xs outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                    />
                  </div>

                  <select
                    value={filterProjectId}
                    onChange={(e) => setFilterProjectId(e.target.value)}
                    className="rounded-lg border border-[#E0E0E0] bg-white px-2 py-1.5 text-xs outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  >
                    <option value="all">Tutti i progetti</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={filterPriority}
                    onChange={(e) => setFilterPriority(Number(e.target.value) as Priority | 0)}
                    className="rounded-lg border border-[#E0E0E0] bg-white px-2 py-1.5 text-xs outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                  >
                    <option value={0}>Tutte</option>
                    <option value={1}>P1</option>
                    <option value={2}>P2</option>
                    <option value={3}>P3</option>
                    <option value={4}>P4</option>
                  </select>
                </div>

                <div className="max-h-36 space-y-1 overflow-y-auto">
                  {filteredTasks.length === 0 ? (
                    <div className="py-2 text-center text-[11px] text-[#888888]">
                      Nessuna attività trovata.
                    </div>
                  ) : (
                    filteredTasks.map((t) => {
                      const proj = projectsById.get(t.projectId);
                      const selected = t.id === taskId;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setTaskId(selected ? null : t.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                            selected
                              ? 'bg-[#DC4C3E]/10 font-semibold text-[#DC4C3E]'
                              : 'hover:bg-[#F5F4F1] dark:hover:bg-[#303030]'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: PRIORITY_CONFIG[t.priority].color }}
                            />
                            <span className="truncate">{t.title}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {proj && (
                              <span className="max-w-[80px] truncate text-[10px] text-[#888888]">
                                {proj.name}
                              </span>
                            )}
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </BottomSheet>
    </>
  );
};
