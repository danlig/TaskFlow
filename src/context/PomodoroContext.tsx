import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { logHabitPomodoroSession } from '../db/database';
import type { Habit } from '../types/todo';
import { getTodayISO } from '../utils/dateUtils';
import { showLocalNotification } from '../utils/notifications';
import { playPomodoroCompleteSound, unlockAudio } from '../utils/soundEffects';
import { useToast } from './ToastContext';

export type PomodoroPhase = 'focus' | 'shortBreak' | 'longBreak';

export interface PomodoroDurations {
  focus: number;
  shortBreak: number;
  longBreak: number;
}

const STORAGE_KEY = 'taskflow_pomodoro_durations';
const SESSION_STORAGE_KEY = 'taskflow_pomodoro_session_v1';
const DEFAULT_DURATIONS: PomodoroDurations = {
  focus: 25,
  shortBreak: 5,
  longBreak: 15,
};

interface PersistedPomodoroSession {
  phase: PomodoroPhase;
  secondsLeft: number;
  endTimeMs: number | null;
  isRunning: boolean;
  taskId: string | null;
  habitId: string | null;
  completedPomodoros: number;
  sessionMinutes: number;
}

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

function loadInitialSession(durations: PomodoroDurations): {
  phase: PomodoroPhase;
  secondsLeft: number;
  endTimeMs: number | null;
  isRunning: boolean;
  taskId: string | null;
  habitId: string | null;
  completedPomodoros: number;
  sessionMinutes: number;
} {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedPomodoroSession>;
      const validPhase: PomodoroPhase =
        parsed.phase === 'focus' || parsed.phase === 'shortBreak' || parsed.phase === 'longBreak'
          ? parsed.phase
          : 'focus';
      const fallbackSecs = durations[validPhase] * 60;
      const completedPomodoros =
        typeof parsed.completedPomodoros === 'number' && parsed.completedPomodoros >= 0
          ? parsed.completedPomodoros
          : 0;
      const sessionMinutes =
        typeof parsed.sessionMinutes === 'number' && parsed.sessionMinutes >= 1
          ? parsed.sessionMinutes
          : durations.focus;

      if (parsed.isRunning && typeof parsed.endTimeMs === 'number') {
        const remaining = Math.max(0, Math.ceil((parsed.endTimeMs - Date.now()) / 1000));
        return {
          phase: validPhase,
          secondsLeft: remaining > 0 ? remaining : 1,
          endTimeMs: remaining > 0 ? parsed.endTimeMs : Date.now() + 200,
          isRunning: true,
          taskId: typeof parsed.taskId === 'string' ? parsed.taskId : null,
          habitId: typeof parsed.habitId === 'string' ? parsed.habitId : null,
          completedPomodoros,
          sessionMinutes,
        };
      }

      if (typeof parsed.secondsLeft === 'number' && parsed.secondsLeft > 0) {
        return {
          phase: validPhase,
          secondsLeft: parsed.secondsLeft,
          endTimeMs: null,
          isRunning: false,
          taskId: typeof parsed.taskId === 'string' ? parsed.taskId : null,
          habitId: typeof parsed.habitId === 'string' ? parsed.habitId : null,
          completedPomodoros,
          sessionMinutes,
        };
      }

      return {
        phase: validPhase,
        secondsLeft: fallbackSecs,
        endTimeMs: null,
        isRunning: false,
        taskId: typeof parsed.taskId === 'string' ? parsed.taskId : null,
        habitId: typeof parsed.habitId === 'string' ? parsed.habitId : null,
        completedPomodoros,
        sessionMinutes,
      };
    }
  } catch {
    // Ignore corrupt localStorage
  }
  return {
    phase: 'focus',
    secondsLeft: durations.focus * 60,
    endTimeMs: null,
    isRunning: false,
    taskId: null,
    habitId: null,
    completedPomodoros: 0,
    sessionMinutes: durations.focus,
  };
}

interface PomodoroContextValue {
  phase: PomodoroPhase;
  secondsLeft: number;
  isRunning: boolean;
  taskId: string | null;
  habitId: string | null;
  completedPomodoros: number;
  durations: PomodoroDurations;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  setTaskId: (id: string | null) => void;
  setHabitId: (id: string | null) => void;
  start: () => void;
  pause: () => void;
  reset: () => void;
  dismiss: () => void;
  skipPhase: () => void;
  setPhase: (phase: PomodoroPhase) => void;
  setDurations: (durations: PomodoroDurations) => void;
  setCustomSeconds: (totalSeconds: number) => void;
  startForTask: (taskId: string) => void;
  startForHabit: (habitId: string, minutes?: number) => void;
  setHabitAutoLogHandler: (handler: ((habit: Habit, date: string, note: string) => void) | null) => void;
}

const PomodoroContext = createContext<PomodoroContextValue | null>(null);

export const PomodoroProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { showToast } = useToast();
  const [durations, setDurationsState] = useState<PomodoroDurations>(loadDurations);
  const initialSessionRef = useRef(loadInitialSession(durations));
  const [phase, setPhaseState] = useState<PomodoroPhase>(initialSessionRef.current.phase);
  const [secondsLeft, setSecondsLeft] = useState<number>(initialSessionRef.current.secondsLeft);
  const [isRunning, setIsRunning] = useState<boolean>(initialSessionRef.current.isRunning);
  const [taskId, setTaskIdState] = useState<string | null>(initialSessionRef.current.taskId);
  const [habitId, setHabitIdState] = useState<string | null>(initialSessionRef.current.habitId);
  const [completedPomodoros, setCompletedPomodoros] = useState<number>(
    initialSessionRef.current.completedPomodoros
  );
  const [panelOpen, setPanelOpen] = useState(false);

  const endTimeRef = useRef<number | null>(initialSessionRef.current.endTimeMs);
  const sessionMinutesRef = useRef<number>(initialSessionRef.current.sessionMinutes);
  const habitAutoLogHandlerRef = useRef<((habit: Habit, date: string, note: string) => void) | null>(
    null
  );
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const advancingRef = useRef(false);

  // Persist timer session across screen locks / page reloads
  useEffect(() => {
    try {
      const payload: PersistedPomodoroSession = {
        phase,
        secondsLeft,
        endTimeMs: isRunning ? endTimeRef.current : null,
        isRunning,
        taskId,
        habitId,
        completedPomodoros,
        sessionMinutes: sessionMinutesRef.current,
      };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }, [completedPomodoros, habitId, isRunning, phase, secondsLeft, taskId]);

  const setTaskId = useCallback((id: string | null) => {
    setTaskIdState(id);
    if (id) setHabitIdState(null);
  }, []);

  const setHabitId = useCallback((id: string | null) => {
    setHabitIdState(id);
    if (id) setTaskIdState(null);
  }, []);

  const setHabitAutoLogHandler = useCallback(
    (handler: ((habit: Habit, date: string, note: string) => void) | null) => {
      habitAutoLogHandlerRef.current = handler;
    },
    []
  );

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
        if (phase === 'focus') {
          sessionMinutesRef.current = next.focus;
        }
      }
    },
    [isRunning, phase]
  );

  const setCustomSeconds = useCallback(
    (totalSeconds: number) => {
      const clamped = Math.max(10, Math.min(180 * 60, Math.round(totalSeconds)));
      endTimeRef.current = null;
      setIsRunning(false);
      setSecondsLeft(clamped);
      const mins = Math.max(1, Math.round(clamped / 60));
      if (phase === 'focus') {
        sessionMinutesRef.current = mins;
      }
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
      endTimeRef.current = null;
      setIsRunning(false);
      setPhaseState(nextPhase);
      setSecondsLeft(durations[nextPhase] * 60);
      if (nextPhase === 'focus') {
        sessionMinutesRef.current = durations.focus;
      }
    },
    [durations]
  );

  const advancePhase = useCallback(
    (notify: boolean) => {
      endTimeRef.current = null;
      setIsRunning(false);
      advancingRef.current = false;

      if (phase === 'focus') {
        const nextCount = completedPomodoros + 1;
        setCompletedPomodoros(nextCount);
        const focusMins = Math.max(1, sessionMinutesRef.current || durations.focus);
        const activeHabitId = habitId;
        const nextPhase: PomodoroPhase = nextCount % 4 === 0 ? 'longBreak' : 'shortBreak';
        setPhaseState(nextPhase);
        setSecondsLeft(durations[nextPhase] * 60);
        sessionMinutesRef.current = durations.focus;

        if (notify && activeHabitId) {
          const today = getTodayISO();
          void logHabitPomodoroSession(activeHabitId, today, focusMins).then((res) => {
            if (!res) return;
            showToast({
              message: `Abitudine "${res.habit.name}" registrata (+${focusMins}m focus)!`,
            });
            if (res.justCompleted && res.habit.autoLog && habitAutoLogHandlerRef.current) {
              habitAutoLogHandlerRef.current(res.habit, today, res.checkIn.note);
            }
          });
        }

        if (notify) {
          playPomodoroCompleteSound('focus');
          if (!activeHabitId) {
            showToast({
              message:
                nextPhase === 'longBreak'
                  ? 'Pomodoro completato! Pausa lunga pronta.'
                  : 'Pomodoro completato! Pausa breve pronta.',
            });
          }
          void showLocalNotification('Pomodoro completato · TaskFlow', {
            body:
              nextPhase === 'longBreak'
                ? 'Ottimo lavoro! Fai una pausa lunga.'
                : 'Ottimo lavoro! Fai una pausa breve.',
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: 'taskflow-pomodoro',
            renotify: true,
            data: { url: '/?action=pomodoro' },
          });
        }
      } else {
        const finishedBreak = phase;
        setPhaseState('focus');
        setSecondsLeft(durations.focus * 60);
        sessionMinutesRef.current = durations.focus;
        if (notify) {
          playPomodoroCompleteSound(finishedBreak);
          showToast({ message: 'Pausa terminata! Pronto per un nuovo focus.' });
          void showLocalNotification('Pausa terminata · TaskFlow', {
            body: 'Pronto per una nuova sessione di focus.',
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: 'taskflow-pomodoro',
            renotify: true,
            data: { url: '/?action=pomodoro' },
          });
        }
      }
    },
    [completedPomodoros, durations, habitId, phase, showToast]
  );

  // Wall-clock accurate timer loop (handles mobile sleep / background throttling)
  useEffect(() => {
    if (!isRunning) return;
    if (!endTimeRef.current) {
      endTimeRef.current = Date.now() + secondsLeft * 1000;
    }

    const tick = () => {
      if (!endTimeRef.current || advancingRef.current) return;
      const remaining = Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000));
      if (remaining <= 0) {
        advancingRef.current = true;
        setSecondsLeft(0);
        window.setTimeout(() => advancePhase(true), 0);
      } else {
        setSecondsLeft(remaining);
      }
    };

    tick();
    const timer = window.setInterval(tick, 500);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [advancePhase, isRunning, secondsLeft]);

  // Keep screen awake while actively viewing a running Pomodoro timer on mobile
  useEffect(() => {
    const releaseWakeLock = () => {
      const lock = wakeLockRef.current;
      wakeLockRef.current = null;
      if (lock) {
        void lock.release().catch(() => {});
      }
    };

    const requestWakeLock = async () => {
      if (
        typeof navigator === 'undefined' ||
        !('wakeLock' in navigator) ||
        !isRunning ||
        !panelOpen ||
        document.visibilityState !== 'visible'
      ) {
        return;
      }
      try {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
      } catch {
        // Ignore unsupported/denied WakeLock
      }
    };

    if (isRunning && panelOpen) {
      void requestWakeLock();
    } else {
      releaseWakeLock();
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isRunning && panelOpen) {
        void requestWakeLock();
      } else {
        releaseWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      releaseWakeLock();
    };
  }, [isRunning, panelOpen]);

  useEffect(() => {
    if (isRunning) {
      const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
      const ss = String(secondsLeft % 60).padStart(2, '0');
      const label = phase === 'focus' ? 'Focus' : 'Pausa';
      document.title = `${mm}:${ss} · ${label} · TaskFlow`;
    } else {
      document.title = 'TaskFlow';
    }
  }, [isRunning, phase, secondsLeft]);

  const start = useCallback(() => {
    unlockAudio();
    const targetSecs = secondsLeft > 0 ? secondsLeft : durations[phase] * 60;
    endTimeRef.current = Date.now() + targetSecs * 1000;
    advancingRef.current = false;
    setIsRunning(true);
  }, [durations, phase, secondsLeft]);

  const pause = useCallback(() => {
    if (endTimeRef.current) {
      const remaining = Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000));
      setSecondsLeft(remaining);
    }
    endTimeRef.current = null;
    setIsRunning(false);
  }, []);

  const reset = useCallback(() => {
    endTimeRef.current = null;
    advancingRef.current = false;
    setIsRunning(false);
    setSecondsLeft(durations[phase] * 60);
  }, [durations, phase]);

  const dismiss = useCallback(() => {
    endTimeRef.current = null;
    advancingRef.current = false;
    setIsRunning(false);
    setPhaseState('focus');
    setSecondsLeft(durations.focus * 60);
    sessionMinutesRef.current = durations.focus;
    setTaskIdState(null);
    setHabitIdState(null);
    setPanelOpen(false);
  }, [durations.focus]);

  const skipPhase = useCallback(() => advancePhase(false), [advancePhase]);

  const startForTask = useCallback(
    (targetTaskId: string) => {
      unlockAudio();
      const targetSecs = durations.focus * 60;
      setHabitIdState(null);
      setTaskIdState(targetTaskId);
      setPhaseState('focus');
      sessionMinutesRef.current = durations.focus;
      endTimeRef.current = Date.now() + targetSecs * 1000;
      advancingRef.current = false;
      setSecondsLeft(targetSecs);
      setIsRunning(true);
      setPanelOpen(true);
    },
    [durations.focus]
  );

  const startForHabit = useCallback(
    (targetHabitId: string, minutes?: number) => {
      unlockAudio();
      const mins =
        typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 1 && minutes <= 180
          ? Math.round(minutes)
          : durations.focus;
      const targetSecs = mins * 60;
      setTaskIdState(null);
      setHabitIdState(targetHabitId);
      setPhaseState('focus');
      sessionMinutesRef.current = mins;
      endTimeRef.current = Date.now() + targetSecs * 1000;
      advancingRef.current = false;
      setSecondsLeft(targetSecs);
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
        startForTask,
        startForHabit,
        setHabitAutoLogHandler,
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
