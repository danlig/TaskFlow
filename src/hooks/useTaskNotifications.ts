import { useEffect, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { toISODate } from '../utils/dateUtils';
import { isHabitScheduledForDate } from '../utils/habitStats';
import { showLocalNotification } from '../utils/notifications';

export function useTaskNotifications() {
  const settings = useLiveQuery(() => db.settings.get('default'), []);
  const enabled = Boolean(settings?.notificationsEnabled);
  const notifiedHabitsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

    const checkDueTasks = async () => {
      const now = new Date();
      const today = toISODate(now);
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
        try {
          await showLocalNotification('Promemoria attività · TaskFlow', {
            body: `${task.title}${task.dueTime ? ` (${task.dueTime})` : ''}`,
            icon: '/pwa-192x192.png',
            tag: `taskflow-${task.id}`,
          });
          await db.tasks.update(task.id, { notifiedAt: Date.now() });
        } catch {
          // Ignore notification errors in restricted contexts
        }
      }

      const activeHabits = await db.habits.filter((h) => !h.archived && h.reminders.length > 0).toArray();
      for (const habit of activeHabits) {
        if (!isHabitScheduledForDate(habit, today)) continue;
        if (!habit.reminders.includes(currentHHMM)) continue;
        const key = `${habit.id}:${today}:${currentHHMM}`;
        if (notifiedHabitsRef.current.has(key)) continue;

        const checkIn = await db.habitCheckIns.get(`${habit.id}:${today}`);
        if (checkIn?.completed) continue;

        notifiedHabitsRef.current.add(key);
        try {
          await showLocalNotification(`${habit.icon} Promemoria abitudine · TaskFlow`, {
            body: `${habit.name} (${currentHHMM})`,
            icon: '/pwa-192x192.png',
            tag: `habit-${key}`,
          });
        } catch {
          // Ignore notification errors
        }
      }
    };

    void checkDueTasks();
    const timer = window.setInterval(() => {
      void checkDueTasks();
    }, 30_000);

    return () => window.clearInterval(timer);
  }, [enabled]);
}
