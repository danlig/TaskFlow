import React from 'react';
import {
  CheckCircle2,
  Coffee,
  Flame,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Timer,
  X,
} from 'lucide-react';
import { usePomodoro, type PomodoroPhase } from '../context/PomodoroContext';
import type { Task } from '../types/todo';
import { BottomSheet } from './BottomSheet';

interface PomodoroWidgetProps {
  tasks: Task[];
  onToggleComplete: (task: Task) => void;
}

export function formatTimerMMSS(totalSeconds: number): string {
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export const PomodoroWidget: React.FC<PomodoroWidgetProps> = ({ tasks, onToggleComplete }) => {
  const {
    phase,
    secondsLeft,
    isRunning,
    taskId,
    completedPomodoros,
    durations,
    panelOpen,
    setPanelOpen,
    setTaskId,
    start,
    pause,
    reset,
    skipPhase,
    setPhase,
    setDurations,
  } = usePomodoro();

  const activeTasks = tasks.filter((t) => !t.isCompleted && t.parentId === null);
  const linkedTask = taskId ? tasks.find((t) => t.id === taskId) ?? null : null;
  const totalPhaseSeconds = durations[phase] * 60;
  const progressPct =
    totalPhaseSeconds > 0
      ? Math.min(100, Math.max(0, ((totalPhaseSeconds - secondsLeft) / totalPhaseSeconds) * 100))
      : 0;

  const isDefaultIdle =
    !isRunning && phase === 'focus' && secondsLeft === durations.focus * 60 && !taskId;

  return (
    <>
      {/* Floating compact pill when panel is closed and timer is running/paused mid-session */}
      {!panelOpen && !isDefaultIdle && (
        <div className="fixed right-4 bottom-[calc(140px+env(safe-area-inset-bottom))] z-30 flex items-center gap-2 rounded-full border border-[#E5E5E5] bg-white/95 py-1.5 pr-2 pl-3 shadow-lg backdrop-blur-md md:bottom-5 dark:border-[#3A3A3A] dark:bg-[#262626]/95">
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
              {phase === 'focus' ? <Flame className="h-3.5 w-3.5" /> : <Coffee className="h-3.5 w-3.5" />}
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
        </div>
      )}

      <BottomSheet
        isOpen={panelOpen}
        onClose={() => setPanelOpen(false)}
        maxWidthClass="md:max-w-md"
        panelClassName="p-5 pt-0 md:pt-5"
      >
        <div className="overflow-y-auto pt-1 md:pt-0">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Timer className="h-5 w-5 text-[#DC4C3E]" />
              <h2 className="text-base font-bold">Pomodoro Timer</h2>
            </div>
            <div className="flex items-center gap-2">
              {completedPomodoros > 0 && (
                <span className="rounded-full bg-[#DC4C3E]/15 px-2 py-0.5 text-[11px] font-semibold text-[#DC4C3E] dark:text-[#FF7A6E]">
                  {completedPomodoros} completati
                </span>
              )}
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
                onClick={() => setPhase(item.id)}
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

          {/* Countdown display + progress bar */}
          <div className="my-5 rounded-2xl border border-[#EEEEEE] bg-[#FCFAF8] p-5 text-center dark:border-[#333333] dark:bg-[#1E1E1E]">
            <div className="font-mono text-5xl font-bold tracking-tight tabular-nums">
              {formatTimerMMSS(secondsLeft)}
            </div>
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
          </div>

          {/* Task association */}
          <div className="space-y-2 rounded-xl border border-[#EEEEEE] p-3.5 dark:border-[#333333]">
            <label className="block text-xs font-semibold text-[#555555] dark:text-[#AAAAAA]">
              Attività associata
            </label>
            <div className="flex items-center gap-2">
              <select
                value={taskId ?? ''}
                onChange={(e) => setTaskId(e.target.value || null)}
                className="min-w-0 flex-1 rounded-xl border border-[#E0E0E0] bg-white px-2.5 py-2 text-xs outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              >
                <option value="">Nessuna attività specifica</option>
                {activeTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>

              {linkedTask && !linkedTask.isCompleted && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleComplete(linkedTask);
                    setTaskId(null);
                  }}
                  title="Completa attività associata"
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#058527]/15 px-2.5 py-2 text-xs font-semibold text-[#058527] hover:bg-[#058527]/25 dark:text-[#4BB543]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Fatto
                </button>
              )}
            </div>
          </div>

          {/* Preset focus durations */}
          <div className="mt-3 flex items-center justify-between text-xs text-[#666666] dark:text-[#AAAAAA]">
            <span>Durata Focus:</span>
            <div className="flex gap-1.5">
              {[15, 25, 45, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setDurations({ ...durations, focus: mins })}
                  className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                    durations.focus === mins
                      ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                      : 'border-[#E0E0E0] dark:border-[#3A3A3A]'
                  }`}
                >
                  {mins}m
                </button>
              ))}
            </div>
          </div>
        </div>
      </BottomSheet>
    </>
  );
};
