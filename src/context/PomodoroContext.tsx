import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getRealtimeClientId } from '../api/client';
import { db, logHabitPomodoroSession, savePomodoroState } from '../db/database';
import type {
  Habit,
  PomodoroDurations,
  PomodoroPhase,
  PomodoroState,
} from '../types/todo';
import { getTodayISO } from '../utils/dateUtils';
import { showLocalNotification } from '../utils/notifications';
import { playPomodoroCompleteSound, unlockAudio } from '../utils/soundEffects';
import { useToast } from './ToastContext';

export type { PomodoroDurations, PomodoroPhase };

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
  controllerClientId?: string | null;
  updatedAt?: number;
}

function loadDurations(): PomodoroDurations {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DURATIONS;
    const parsed = JSON.parse(raw) as Partial<PomodoroDurations>;
    return {
      focus: typeof parsed.focus === 'number' && parsed.focus >= 1 && parsed.focus <= 180 ? parsed.focus : 25,
      shortBreak:
        typeof parsed.shortBreak === 'number' && parsed.shortBreak >= 1 && parsed.shortBreak <= 180
          ? parsed.shortBreak
          : 5,
      longBreak:
        typeof parsed.longBreak === 'number' && parsed.longBreak >= 1 && parsed.longBreak <= 180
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
  controllerClientId: string | null;
  updatedAt: number;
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
      const controllerClientId =
        typeof parsed.controllerClientId === 'string' ? parsed.controllerClientId : null;
      const updatedAt =
        typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
          ? parsed.updatedAt
          : 0;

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
          controllerClientId,
          updatedAt,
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
          controllerClientId,
          updatedAt,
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
        controllerClientId,
        updatedAt,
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
    controllerClientId: null,
    updatedAt: 0,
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
  const controllerClientIdRef = useRef<string | null>(initialSessionRef.current.controllerClientId);
  const lastSyncedUpdatedAtRef = useRef<number>(initialSessionRef.current.updatedAt);
  const hadDbRowRef = useRef<boolean>(false);
  const graceTimerRef = useRef<number | null>(null);
  const habitAutoLogHandlerRef = useRef<((habit: Habit, date: string, note: string) => void) | null>(
    null
  );
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const advancingRef = useRef(false);

  const stateSnapshotRef = useRef({
    phase,
    secondsLeft,
    isRunning,
    taskId,
    habitId,
    completedPomodoros,
    durations,
  });
  stateSnapshotRef.current = {
    phase,
    secondsLeft,
    isRunning,
    taskId,
    habitId,
    completedPomodoros,
    durations,
  };

  const livePomodoro = useLiveQuery(() => db.pomodoro.get('default'), []);

  const clearGraceTimer = useCallback(() => {
    if (graceTimerRef.current !== null) {
      window.clearTimeout(graceTimerRef.current);
      graceTimerRef.current = null;
    }
  }, []);

  const persistAndSync = useCallback(
    (next: Omit<PomodoroState, 'id' | 'updatedAt'>) => {
      clearGraceTimer();
      const nextUpdatedAt = Math.max(Date.now(), lastSyncedUpdatedAtRef.current + 1);
      lastSyncedUpdatedAtRef.current = nextUpdatedAt;
      controllerClientIdRef.current = next.controllerClientId ?? null;
      hadDbRowRef.current = true;
      void savePomodoroState({
        id: 'default',
        ...next,
        updatedAt: nextUpdatedAt,
      });
    },
    [clearGraceTimer]
  );

  // Apply remote / synced Pomodoro updates from Dexie (WebSocket or D1 pull)
  useEffect(() => {
    if (livePomodoro === undefined) {
      if (hadDbRowRef.current) {
        hadDbRowRef.current = false;
        clearGraceTimer();
        endTimeRef.current = null;
        advancingRef.current = false;
        lastSyncedUpdatedAtRef.current = 0;
        controllerClientIdRef.current = null;
        sessionMinutesRef.current = DEFAULT_DURATIONS.focus;
        setDurationsState(DEFAULT_DURATIONS);
        setPhaseState('focus');
        setSecondsLeft(DEFAULT_DURATIONS.focus * 60);
        setIsRunning(false);
        setTaskIdState(null);
        setHabitIdState(null);
        setCompletedPomodoros(0);
        setPanelOpen(false);
        try {
          localStorage.removeItem(SESSION_STORAGE_KEY);
        } catch {
          // Ignore storage errors
        }
      }
      return;
    }

    hadDbRowRef.current = true;
    if (livePomodoro.updatedAt <= lastSyncedUpdatedAtRef.current) {
      return;
    }

    const wasWaitingRemoteCompletion = graceTimerRef.current !== null;
    const prevPhase = stateSnapshotRef.current.phase;
    clearGraceTimer();

    lastSyncedUpdatedAtRef.current = livePomodoro.updatedAt;
    advancingRef.current = false;
    controllerClientIdRef.current = livePomodoro.controllerClientId ?? null;
    sessionMinutesRef.current = livePomodoro.sessionMinutes;

    setDurationsState(livePomodoro.durations);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(livePomodoro.durations));
    } catch {
      // Ignore storage errors
    }

    setPhaseState(livePomodoro.phase);
    setTaskIdState(livePomodoro.taskId);
    setHabitIdState(livePomodoro.habitId);
    setCompletedPomodoros(livePomodoro.completedPomodoros);

    if (livePomodoro.isRunning && livePomodoro.endTimeMs) {
      const remaining = Math.max(0, Math.ceil((livePomodoro.endTimeMs - Date.now()) / 1000));
      endTimeRef.current = remaining > 0 ? livePomodoro.endTimeMs : Date.now() + 200;
      setSecondsLeft(remaining > 0 ? remaining : 1);
      setIsRunning(true);
    } else {
      endTimeRef.current = null;
      setSecondsLeft(livePomodoro.secondsLeft);
      setIsRunning(false);
    }

    if (wasWaitingRemoteCompletion && !livePomodoro.isRunning && livePomodoro.phase !== prevPhase) {
      if (prevPhase === 'focus') {
        playPomodoroCompleteSound('focus');
        showToast({
          message:
            livePomodoro.phase === 'longBreak'
              ? 'Pomodoro completato! Pausa lunga pronta.'
              : 'Pomodoro completato! Pausa breve pronta.',
        });
      } else {
        playPomodoroCompleteSound(prevPhase);
        showToast({ message: 'Pausa terminata! Pronto per un nuovo focus.' });
      }
    }
  }, [clearGraceTimer, livePomodoro, showToast]);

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
        controllerClientId: controllerClientIdRef.current,
        updatedAt: lastSyncedUpdatedAtRef.current,
      };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }, [completedPomodoros, habitId, isRunning, phase, secondsLeft, taskId]);

  const setTaskId = useCallback(
    (id: string | null) => {
      const cur = stateSnapshotRef.current;
      const nextHabitId = id ? null : cur.habitId;
      setTaskIdState(id);
      if (id) setHabitIdState(null);
      const clientId = getRealtimeClientId();
      const remaining =
        cur.isRunning && endTimeRef.current
          ? Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000))
          : cur.secondsLeft;
      persistAndSync({
        phase: cur.phase,
        secondsLeft: remaining,
        endTimeMs: cur.isRunning ? endTimeRef.current : null,
        isRunning: cur.isRunning,
        taskId: id,
        habitId: nextHabitId,
        completedPomodoros: cur.completedPomodoros,
        sessionMinutes: sessionMinutesRef.current,
        durations: cur.durations,
        controllerClientId: controllerClientIdRef.current ?? clientId,
      });
    },
    [persistAndSync]
  );

  const setHabitId = useCallback(
    (id: string | null) => {
      const cur = stateSnapshotRef.current;
      const nextTaskId = id ? null : cur.taskId;
      setHabitIdState(id);
      if (id) setTaskIdState(null);
      const clientId = getRealtimeClientId();
      const remaining =
        cur.isRunning && endTimeRef.current
          ? Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000))
          : cur.secondsLeft;
      persistAndSync({
        phase: cur.phase,
        secondsLeft: remaining,
        endTimeMs: cur.isRunning ? endTimeRef.current : null,
        isRunning: cur.isRunning,
        taskId: nextTaskId,
        habitId: id,
        completedPomodoros: cur.completedPomodoros,
        sessionMinutes: sessionMinutesRef.current,
        durations: cur.durations,
        controllerClientId: controllerClientIdRef.current ?? clientId,
      });
    },
    [persistAndSync]
  );

  const setHabitAutoLogHandler = useCallback(
    (handler: ((habit: Habit, date: string, note: string) => void) | null) => {
      habitAutoLogHandlerRef.current = handler;
    },
    []
  );

  const setDurations = useCallback(
    (next: PomodoroDurations) => {
      const cur = stateSnapshotRef.current;
      setDurationsState(next);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      let nextSecondsLeft = cur.secondsLeft;
      if (!cur.isRunning) {
        nextSecondsLeft = next[cur.phase] * 60;
        setSecondsLeft(nextSecondsLeft);
        if (cur.phase === 'focus') {
          sessionMinutesRef.current = next.focus;
        }
      } else if (endTimeRef.current) {
        nextSecondsLeft = Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000));
      }
      persistAndSync({
        phase: cur.phase,
        secondsLeft: nextSecondsLeft,
        endTimeMs: cur.isRunning ? endTimeRef.current : null,
        isRunning: cur.isRunning,
        taskId: cur.taskId,
        habitId: cur.habitId,
        completedPomodoros: cur.completedPomodoros,
        sessionMinutes: sessionMinutesRef.current,
        durations: next,
        controllerClientId: controllerClientIdRef.current ?? getRealtimeClientId(),
      });
    },
    [persistAndSync]
  );

  const setCustomSeconds = useCallback(
    (totalSeconds: number) => {
      const cur = stateSnapshotRef.current;
      const clamped = Math.max(10, Math.min(180 * 60, Math.round(totalSeconds)));
      endTimeRef.current = null;
      advancingRef.current = false;
      setIsRunning(false);
      setSecondsLeft(clamped);
      const mins = Math.max(1, Math.round(clamped / 60));
      if (cur.phase === 'focus') {
        sessionMinutesRef.current = mins;
      }
      const nextDurations = { ...cur.durations, [cur.phase]: mins };
      setDurationsState(nextDurations);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextDurations));
      } catch {
        // Ignore storage errors
      }
      persistAndSync({
        phase: cur.phase,
        secondsLeft: clamped,
        endTimeMs: null,
        isRunning: false,
        taskId: cur.taskId,
        habitId: cur.habitId,
        completedPomodoros: cur.completedPomodoros,
        sessionMinutes: sessionMinutesRef.current,
        durations: nextDurations,
        controllerClientId: getRealtimeClientId(),
      });
    },
    [persistAndSync]
  );

  const setPhase = useCallback(
    (nextPhase: PomodoroPhase) => {
      const cur = stateSnapshotRef.current;
      const nextSeconds = cur.durations[nextPhase] * 60;
      endTimeRef.current = null;
      advancingRef.current = false;
      setIsRunning(false);
      setPhaseState(nextPhase);
      setSecondsLeft(nextSeconds);
      if (nextPhase === 'focus') {
        sessionMinutesRef.current = cur.durations.focus;
      }
      persistAndSync({
        phase: nextPhase,
        secondsLeft: nextSeconds,
        endTimeMs: null,
        isRunning: false,
        taskId: cur.taskId,
        habitId: cur.habitId,
        completedPomodoros: cur.completedPomodoros,
        sessionMinutes: sessionMinutesRef.current,
        durations: cur.durations,
        controllerClientId: getRealtimeClientId(),
      });
    },
    [persistAndSync]
  );

  const advancePhase = useCallback(
    (notify: boolean) => {
      const cur = stateSnapshotRef.current;
      endTimeRef.current = null;
      setIsRunning(false);
      advancingRef.current = false;

      if (cur.phase === 'focus') {
        const nextCount = cur.completedPomodoros + 1;
        setCompletedPomodoros(nextCount);
        const focusMins = Math.max(1, sessionMinutesRef.current || cur.durations.focus);
        const activeHabitId = cur.habitId;
        const nextPhase: PomodoroPhase = nextCount % 4 === 0 ? 'longBreak' : 'shortBreak';
        const nextSeconds = cur.durations[nextPhase] * 60;
        setPhaseState(nextPhase);
        setSecondsLeft(nextSeconds);
        sessionMinutesRef.current = cur.durations.focus;

        persistAndSync({
          phase: nextPhase,
          secondsLeft: nextSeconds,
          endTimeMs: null,
          isRunning: false,
          taskId: cur.taskId,
          habitId: cur.habitId,
          completedPomodoros: nextCount,
          sessionMinutes: cur.durations.focus,
          durations: cur.durations,
          controllerClientId: getRealtimeClientId(),
        });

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
        const finishedBreak = cur.phase;
        const nextSeconds = cur.durations.focus * 60;
        setPhaseState('focus');
        setSecondsLeft(nextSeconds);
        sessionMinutesRef.current = cur.durations.focus;

        persistAndSync({
          phase: 'focus',
          secondsLeft: nextSeconds,
          endTimeMs: null,
          isRunning: false,
          taskId: cur.taskId,
          habitId: cur.habitId,
          completedPomodoros: cur.completedPomodoros,
          sessionMinutes: cur.durations.focus,
          durations: cur.durations,
          controllerClientId: getRealtimeClientId(),
        });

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
    [persistAndSync, showToast]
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
        const controllerId = controllerClientIdRef.current;
        const isOnline = typeof navigator === 'undefined' || navigator.onLine;
        const isControlledElsewhere =
          isOnline && Boolean(controllerId) && controllerId !== getRealtimeClientId();

        if (isControlledElsewhere) {
          // Give the controlling device a brief window to broadcast completion & log habits once
          clearGraceTimer();
          graceTimerRef.current = window.setTimeout(() => {
            graceTimerRef.current = null;
            advancePhase(true);
          }, 1500);
        } else {
          window.setTimeout(() => advancePhase(true), 0);
        }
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
  }, [advancePhase, clearGraceTimer, isRunning, secondsLeft]);

  useEffect(() => () => clearGraceTimer(), [clearGraceTimer]);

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
    const cur = stateSnapshotRef.current;
    const targetSecs = cur.secondsLeft > 0 ? cur.secondsLeft : cur.durations[cur.phase] * 60;
    const nextEndTime = Date.now() + targetSecs * 1000;
    endTimeRef.current = nextEndTime;
    advancingRef.current = false;
    setSecondsLeft(targetSecs);
    setIsRunning(true);
    persistAndSync({
      phase: cur.phase,
      secondsLeft: targetSecs,
      endTimeMs: nextEndTime,
      isRunning: true,
      taskId: cur.taskId,
      habitId: cur.habitId,
      completedPomodoros: cur.completedPomodoros,
      sessionMinutes: sessionMinutesRef.current,
      durations: cur.durations,
      controllerClientId: getRealtimeClientId(),
    });
  }, [persistAndSync]);

  const pause = useCallback(() => {
    const cur = stateSnapshotRef.current;
    const remaining = endTimeRef.current
      ? Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000))
      : cur.secondsLeft;
    setSecondsLeft(remaining);
    endTimeRef.current = null;
    advancingRef.current = false;
    setIsRunning(false);
    persistAndSync({
      phase: cur.phase,
      secondsLeft: remaining,
      endTimeMs: null,
      isRunning: false,
      taskId: cur.taskId,
      habitId: cur.habitId,
      completedPomodoros: cur.completedPomodoros,
      sessionMinutes: sessionMinutesRef.current,
      durations: cur.durations,
      controllerClientId: getRealtimeClientId(),
    });
  }, [persistAndSync]);

  const reset = useCallback(() => {
    const cur = stateSnapshotRef.current;
    const nextSeconds = cur.durations[cur.phase] * 60;
    endTimeRef.current = null;
    advancingRef.current = false;
    setIsRunning(false);
    setSecondsLeft(nextSeconds);
    persistAndSync({
      phase: cur.phase,
      secondsLeft: nextSeconds,
      endTimeMs: null,
      isRunning: false,
      taskId: cur.taskId,
      habitId: cur.habitId,
      completedPomodoros: cur.completedPomodoros,
      sessionMinutes: sessionMinutesRef.current,
      durations: cur.durations,
      controllerClientId: getRealtimeClientId(),
    });
  }, [persistAndSync]);

  const dismiss = useCallback(() => {
    const cur = stateSnapshotRef.current;
    const nextSeconds = cur.durations.focus * 60;
    endTimeRef.current = null;
    advancingRef.current = false;
    setIsRunning(false);
    setPhaseState('focus');
    setSecondsLeft(nextSeconds);
    sessionMinutesRef.current = cur.durations.focus;
    setTaskIdState(null);
    setHabitIdState(null);
    setPanelOpen(false);
    persistAndSync({
      phase: 'focus',
      secondsLeft: nextSeconds,
      endTimeMs: null,
      isRunning: false,
      taskId: null,
      habitId: null,
      completedPomodoros: cur.completedPomodoros,
      sessionMinutes: cur.durations.focus,
      durations: cur.durations,
      controllerClientId: getRealtimeClientId(),
    });
  }, [persistAndSync]);

  const skipPhase = useCallback(() => advancePhase(false), [advancePhase]);

  const startForTask = useCallback(
    (targetTaskId: string) => {
      unlockAudio();
      const cur = stateSnapshotRef.current;
      const targetSecs = cur.durations.focus * 60;
      const nextEndTime = Date.now() + targetSecs * 1000;
      setHabitIdState(null);
      setTaskIdState(targetTaskId);
      setPhaseState('focus');
      sessionMinutesRef.current = cur.durations.focus;
      endTimeRef.current = nextEndTime;
      advancingRef.current = false;
      setSecondsLeft(targetSecs);
      setIsRunning(true);
      setPanelOpen(true);
      persistAndSync({
        phase: 'focus',
        secondsLeft: targetSecs,
        endTimeMs: nextEndTime,
        isRunning: true,
        taskId: targetTaskId,
        habitId: null,
        completedPomodoros: cur.completedPomodoros,
        sessionMinutes: cur.durations.focus,
        durations: cur.durations,
        controllerClientId: getRealtimeClientId(),
      });
    },
    [persistAndSync]
  );

  const startForHabit = useCallback(
    (targetHabitId: string, minutes?: number) => {
      unlockAudio();
      const cur = stateSnapshotRef.current;
      const mins =
        typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 1 && minutes <= 180
          ? Math.round(minutes)
          : cur.durations.focus;
      const targetSecs = mins * 60;
      const nextEndTime = Date.now() + targetSecs * 1000;
      setTaskIdState(null);
      setHabitIdState(targetHabitId);
      setPhaseState('focus');
      sessionMinutesRef.current = mins;
      endTimeRef.current = nextEndTime;
      advancingRef.current = false;
      setSecondsLeft(targetSecs);
      setIsRunning(true);
      setPanelOpen(true);
      persistAndSync({
        phase: 'focus',
        secondsLeft: targetSecs,
        endTimeMs: nextEndTime,
        isRunning: true,
        taskId: null,
        habitId: targetHabitId,
        completedPomodoros: cur.completedPomodoros,
        sessionMinutes: mins,
        durations: cur.durations,
        controllerClientId: getRealtimeClientId(),
      });
    },
    [persistAndSync]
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
