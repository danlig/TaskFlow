import { useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { api } from '../api/client';
import { useAuthSync } from '../context/AuthSyncContext';
import { db } from '../db/database';
import { toISODate } from '../utils/dateUtils';
import { isHabitScheduledForDate } from '../utils/habitStats';
import {
  getLocalTimezone,
  isNotificationSupported,
  isPushSupported,
  showLocalNotification,
  subscribeToWebPush,
} from '../utils/notifications';

const HABIT_NOTIFIED_PREFIX = 'taskflow_notified_habits_';
const HABIT_CATCHUP_MINUTES = 60;

function parseHHMMToMinutes(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function loadNotifiedHabitsForDay(today: string, fallback: Set<string>): Set<string> {
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback;
  }
  try {
    const activeKey = `${HABIT_NOTIFIED_PREFIX}${today}`;
    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(HABIT_NOTIFIED_PREFIX) && k !== activeKey) {
        window.localStorage.removeItem(k);
      }
    }
    const raw = window.localStorage.getItem(activeKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string') fallback.add(item);
      }
    }
  } catch {
    // Ignore storage access errors in private browsing
  }
  return fallback;
}

function saveNotifiedHabitsForDay(today: string, keys: Set<string>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const todayKeys = Array.from(keys).filter((k) => k.includes(`:${today}:`));
    window.localStorage.setItem(
      `${HABIT_NOTIFIED_PREFIX}${today}`,
      JSON.stringify(todayKeys)
    );
  } catch {
    // Ignore storage quota/access errors
  }
}

export function useTaskNotifications() {
  const { user } = useAuthSync();
  const settings = useLiveQuery(() => db.settings.get('default'), []);
  const enabled = Boolean(settings?.notificationsEnabled);
  const notifiedHabitsRef = useRef<Set<string>>(new Set());

  // Foreground + wake-up local notification checks (tasks + habits)
  useEffect(() => {
    if (!enabled) return;
    if (!isNotificationSupported() || Notification.permission !== 'granted') return;

    let cancelled = false;

    const checkDueTasks = async () => {
      if (cancelled) return;
      const now = new Date();
      const today = toISODate(now);
      const currentMinutes = now.getHours() * 60 + now.getMinutes();
      const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(
        now.getMinutes()
      ).padStart(2, '0')}`;

      const candidates = await db.tasks
        .filter(
          (t) =>
            !t.isCompleted &&
            t.dueDate !== null &&
            t.dueTime !== null &&
            t.notifiedAt === null &&
            (t.dueDate < today || (t.dueDate === today && t.dueTime <= currentHHMM))
        )
        .toArray();

      for (const task of candidates) {
        if (cancelled) return;
        try {
          const shown = await showLocalNotification('Promemoria attività · TaskFlow', {
            body: `${task.title}${task.dueTime ? ` (${task.dueTime})` : ''}`,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: `taskflow-${task.id}`,
            renotify: false,
            data: { url: '/?view=today', taskId: task.id },
          });
          if (shown) {
            await db.tasks.update(task.id, { notifiedAt: Date.now() });
          }
        } catch {
          // Ignore notification errors in restricted contexts
        }
      }

      const notifiedHabits = loadNotifiedHabitsForDay(today, notifiedHabitsRef.current);
      const activeHabits = await db.habits
        .filter((h) => !h.archived && h.reminders.length > 0)
        .toArray();

      for (const habit of activeHabits) {
        if (cancelled) return;
        if (!isHabitScheduledForDate(habit, today)) continue;

        const checkIn = await db.habitCheckIns.get(`${habit.id}:${today}`);
        if (checkIn?.completed) continue;

        for (const reminder of habit.reminders) {
          const reminderMinutes = parseHHMMToMinutes(reminder);
          if (reminderMinutes === null) continue;
          const diff = currentMinutes - reminderMinutes;
          if (diff < 0 || diff > HABIT_CATCHUP_MINUTES) continue;

          const key = `${habit.id}:${today}:${reminder}`;
          if (notifiedHabits.has(key)) continue;

          try {
            const shown = await showLocalNotification(
              `${habit.icon} Promemoria abitudine · TaskFlow`,
              {
                body: `${habit.name} (${reminder})`,
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
                tag: `habit-${key}`,
                renotify: false,
                data: { url: '/?view=habits', habitId: habit.id },
              }
            );
            if (shown) {
              notifiedHabits.add(key);
              saveNotifiedHabitsForDay(today, notifiedHabits);
            }
          } catch {
            // Ignore notification errors
          }
        }
      }
    };

    void checkDueTasks();
    const timer = window.setInterval(() => {
      void checkDueTasks();
    }, 30_000);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkDueTasks();
      }
    };
    const onFocus = () => {
      void checkDueTasks();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled]);

  // Keep Web Push subscription synchronized with the Worker when signed in
  useEffect(() => {
    if (!enabled || !user) return;
    if (!isPushSupported() || Notification.permission !== 'granted') return;

    let cancelled = false;
    const syncSubscription = async () => {
      try {
        const { publicKey } = await api.getVapidPublicKey();
        if (cancelled || !publicKey) return;
        const sub = await subscribeToWebPush(publicKey);
        if (cancelled || !sub) return;
        await api.subscribePush({
          endpoint: sub.endpoint,
          keys: sub.keys,
          timezone: getLocalTimezone(),
        });
      } catch {
        // Offline or push service unavailable; will retry on next open
      }
    };

    void syncSubscription();
    return () => {
      cancelled = true;
    };
  }, [enabled, user]);
}
