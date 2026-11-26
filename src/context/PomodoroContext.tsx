import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useToast } from './ToastContext';

export type PomodoroPhase = 'focus' | 'shortBreak' | 'longBreak';

export interface PomodoroDurations {
  focus: number;
  shortBreak: number;
  longBreak: number;
}

const STORAGE_KEY = 'taskflow_pomodoro_durations';
const DEFAULT_DURATIONS: PomodoroDurations = {
  focus: 25,
  shortBreak: 5,
  longBreak: 15,
};

function loadDurations(): PomodoroDurations {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DURATIONS;
    const parsed = JSON.parse(raw) as Partial<PomodoroDurations>;
    return {
      focus: typeof parsed.focus === 'number' && parsed.focus >= 5 && parsed.focus <= 90 ? parsed.focus : 25,
      shortBreak:
        typeof parsed.shortBreak === 'number' && parsed.shortBreak >= 1 && parsed.shortBreak <= 30
          ? parsed.shortBreak
          : 5,
      longBreak:
        typeof parsed.longBreak === 'number' && parsed.longBreak >= 5 && parsed.longBreak <= 45
          ? parsed.longBreak
          : 15,
    };
  } catch {
    return DEFAULT_DURATIONS;
  }
}

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const playNote = (freq: number, startOffset: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + startOffset);
      osc.stop(ctx.currentTime + startOffset + dur + 0.02);
    };
    playNote(587.33, 0, 0.18);
    playNote(880, 0.2, 0.28);
  } catch {
    // Ignore audio context restrictions
  }
}

interface PomodoroContextValue {
  phase: PomodoroPhase;
  secondsLeft: number;
  isRunning: boolean;
  taskId: string | null;
  completedPomodoros: number;
  durations: PomodoroDurations;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  setTaskId: (id: string | null) => void;
  start: () => void;
  pause: () => void;
  reset: () => void;
  skipPhase: () => void;
  setPhase: (phase: PomodoroPhase) => void;
  setDurations: (durations: PomodoroDurations) => void;
  setCustomSeconds: (totalSeconds: number) => void;
  startForTask: (taskId: string) => void;
}

const PomodoroContext = createContext<PomodoroContextValue | null>(null);

export const PomodoroProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { showToast } = useToast();
  const [durations, setDurationsState] = useState<PomodoroDurations>(loadDurations);
  const [phase, setPhaseState] = useState<PomodoroPhase>('focus');
  const [secondsLeft, setSecondsLeft] = useState(() => loadDurations().focus * 60);
  const [isRunning, setIsRunning] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [completedPomodoros, setCompletedPomodoros] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);

  const setDurations = useCallback(
    (next: PomodoroDurations) => {
      setDurationsState(next);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      if (!isRunning) {
        setSecondsLeft(next[phase] * 60);
      }
    },
    [isRunning, phase]
  );

  const setCustomSeconds = useCallback(
    (totalSeconds: number) => {
      const clamped = Math.max(10, Math.min(180 * 60, Math.round(totalSeconds)));
      setIsRunning(false);
      setSecondsLeft(clamped);
      const mins = Math.max(1, Math.round(clamped / 60));
      const next = { ...durations, [phase]: mins };
      setDurationsState(next);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
    },
    [durations, phase]
  );

  const setPhase = useCallback(
    (nextPhase: PomodoroPhase) => {
      setIsRunning(false);
      setPhaseState(nextPhase);
      setSecondsLeft(durations[nextPhase] * 60);
    },
    [durations]
  );

  const advancePhase = useCallback(
    (notify: boolean) => {
      setIsRunning(false);
      if (phase === 'focus') {
        const nextCount = completedPomodoros + 1;
        setCompletedPomodoros(nextCount);
        const nextPhase: PomodoroPhase = nextCount % 4 === 0 ? 'longBreak' : 'shortBreak';
        setPhaseState(nextPhase);
        setSecondsLeft(durations[nextPhase] * 60);
        if (notify) {
          playBeep();
          showToast({
            message:
              nextPhase === 'longBreak'
                ? 'Pomodoro completato! Pausa lunga pronta.'
                : 'Pomodoro completato! Pausa breve pronta.',
          });
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try {
              new Notification('Pomodoro completato · TaskFlow', {
                body:
                  nextPhase === 'longBreak'
                    ? 'Ottimo lavoro! Fai una pausa lunga.'
                    : 'Ottimo lavoro! Fai una pausa breve.',
                icon: '/pwa-192x192.png',
              });
            } catch {
              // Ignore notification error
            }
          }
        }
      } else {
        setPhaseState('focus');
        setSecondsLeft(durations.focus * 60);
        if (notify) {
          playBeep();
          showToast({ message: 'Pausa terminata! Pronto per un nuovo focus.' });
        }
      }
    },
    [completedPomodoros, durations, phase, showToast]
  );

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.setTimeout(() => advancePhase(true), 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [advancePhase, isRunning]);

  useEffect(() => {
    if (isRunning) {
      const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
      const ss = String(secondsLeft % 60).padStart(2, '0');
      const label = phase === 'focus' ? 'Focus' : 'Pausa';
      document.title = `${mm}:${ss} · ${label} · TaskFlow`;
    } else {
      document.title = 'TaskFlow — Todo List Locale';
    }
  }, [isRunning, phase, secondsLeft]);

  const start = useCallback(() => setIsRunning(true), []);
  const pause = useCallback(() => setIsRunning(false), []);
  const reset = useCallback(() => {
    setIsRunning(false);
    setSecondsLeft(durations[phase] * 60);
  }, [durations, phase]);
  const skipPhase = useCallback(() => advancePhase(false), [advancePhase]);

  const startForTask = useCallback(
    (targetTaskId: string) => {
      setTaskId(targetTaskId);
      setPhaseState('focus');
      setSecondsLeft(durations.focus * 60);
      setIsRunning(true);
      setPanelOpen(true);
    },
    [durations.focus]
  );

  return (
    <PomodoroContext.Provider
      value={{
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
        setCustomSeconds,
        startForTask,
      }}
    >
      {children}
    </PomodoroContext.Provider>
  );
};

export function usePomodoro(): PomodoroContextValue {
  const ctx = useContext(PomodoroContext);
  if (!ctx) {
    throw new Error('usePomodoro must be used inside PomodoroProvider');
  }
  return ctx;
}
