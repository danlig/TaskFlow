import { ensureDatabaseSchema } from './schema.ts';
import type { Env } from './types.ts';
import {
  getOrCreateVapidKeys,
  sendWebPush,
  type WebPushPayload,
  type WebPushSubscriptionRecord,
} from './webPush.ts';

interface SubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  timezone: string;
  updated_at: number;
}

interface DueTaskRow {
  id: string;
  title: string;
  due_date: string;
  due_time: string;
}

interface ActiveHabitRow {
  id: string;
  name: string;
  icon: string;
  frequency_json: string;
  reminders_json: string;
  created_at: number;
}

interface HabitFrequencyJson {
  type?: 'specific_days' | 'times_per_week' | 'interval';
  daysOfWeek?: number[];
  intervalDays?: number;
  startDate?: string;
}

function getLocalDateTimeParts(
  now: Date,
  timeZone: string
): { dateISO: string; hhmm: string; minutesOfDay: number; weekday: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  });

  const parts = formatter.formatToParts(now);
  const map = new Map<string, string>();
  for (const part of parts) {
    map.set(part.type, part.value);
  }

  const year = map.get('year') ?? '1970';
  const month = map.get('month') ?? '01';
  const day = map.get('day') ?? '01';
  let hourNum = Number(map.get('hour') ?? '0');
  if (hourNum === 24) hourNum = 0;
  const minNum = Number(map.get('minute') ?? '0');

  const weekdayStr = (map.get('weekday') ?? 'Sun').toLowerCase();
  const weekdayMap: Record<string, number> = {
    sun: 0,
    mon: 1,
    tue: 2,
    wed: 3,
    thu: 4,
    fri: 5,
    sat: 6,
  };
  const weekday = weekdayMap[weekdayStr.slice(0, 3)] ?? now.getUTCDay();

  return {
    dateISO: `${year}-${month}-${day}`,
    hhmm: `${String(hourNum).padStart(2, '0')}:${String(minNum).padStart(2, '0')}`,
    minutesOfDay: hourNum * 60 + minNum,
    weekday,
  };
}

function parseHHMMToMinutes(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function diffDaysISO(fromISO: string, toISO: string): number {
  const [fy, fm, fd] = fromISO.split('-').map(Number);
  const [ty, tm, td] = toISO.split('-').map(Number);
  const fromUtc = Date.UTC(fy, (fm || 1) - 1, fd || 1);
  const toUtc = Date.UTC(ty, (tm || 1) - 1, td || 1);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

function isHabitScheduledToday(
  habit: ActiveHabitRow,
  dateISO: string,
  weekday: number,
  timeZone: string
): boolean {
  let freq: HabitFrequencyJson = {};
  try {
    freq = JSON.parse(habit.frequency_json) as HabitFrequencyJson;
  } catch {
    return true;
  }

  const startISO =
    typeof freq.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(freq.startDate)
      ? freq.startDate
      : getLocalDateTimeParts(new Date(habit.created_at), timeZone).dateISO;

  if (dateISO < startISO) return false;

  if (freq.type === 'specific_days') {
    const days = Array.isArray(freq.daysOfWeek) ? freq.daysOfWeek : [0, 1, 2, 3, 4, 5, 6];
    return days.includes(weekday);
  }

  if (freq.type === 'interval') {
    const interval = Math.max(1, Number(freq.intervalDays ?? 1));
    const diff = diffDaysISO(startISO, dateISO);
    return diff >= 0 && diff % interval === 0;
  }

  return true;
}

async function tryClaimSentKey(env: Env, key: string, userId: string, nowMs: number): Promise<boolean> {
  const res = await env.DB.prepare(
    `INSERT OR IGNORE INTO push_sent_log (key, user_id, sent_at) VALUES (?, ?, ?)`
  )
    .bind(key, userId, nowMs)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

async function broadcastToUserSubscriptions(
  env: Env,
  subs: WebPushSubscriptionRecord[],
  payload: WebPushPayload,
  vapidKeys: { publicKey: string; privateJwk: string }
): Promise<void> {
  for (const sub of subs) {
    try {
      const result = await sendWebPush(sub, payload, vapidKeys, env.VAPID_SUBJECT);
      if (result.gone) {
        await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id = ?`)
          .bind(sub.id)
          .run();
      }
    } catch {
      // Best-effort delivery per device
    }
  }
}

export async function runScheduledPushNotifications(
  env: Env,
  now = new Date()
): Promise<{ sentCount: number }> {
  await ensureDatabaseSchema(env.DB);

  const subsRes = await env.DB.prepare(
    `SELECT id, user_id, endpoint, p256dh, auth, timezone, updated_at
     FROM push_subscriptions
     ORDER BY updated_at DESC`
  ).all<SubscriptionRow>();

  const rows = subsRes.results ?? [];
  if (rows.length === 0) {
    return { sentCount: 0 };
  }

  const byUser = new Map<string, WebPushSubscriptionRecord[]>();
  for (const row of rows) {
    const list = byUser.get(row.user_id) ?? [];
    list.push({
      id: row.id,
      userId: row.user_id,
      endpoint: row.endpoint,
      p256dh: row.p256dh,
      auth: row.auth,
      timezone: row.timezone || 'Europe/Rome',
    });
    byUser.set(row.user_id, list);
  }

  const vapidKeys = await getOrCreateVapidKeys(env);
  const nowMs = now.getTime();
  let sentCount = 0;

  for (const [userId, subs] of byUser.entries()) {
    const timeZone = subs[0]?.timezone || 'Europe/Rome';
    let local: ReturnType<typeof getLocalDateTimeParts>;
    try {
      local = getLocalDateTimeParts(now, timeZone);
    } catch {
      local = getLocalDateTimeParts(now, 'Europe/Rome');
    }

    const dueTasksRes = await env.DB.prepare(
      `SELECT id, title, due_date, due_time
       FROM user_tasks
       WHERE user_id = ?
         AND is_completed = 0
         AND deleted_at IS NULL
         AND due_date = ?
         AND due_time IS NOT NULL
         AND due_time <= ?`
    )
      .bind(userId, local.dateISO, local.hhmm)
      .all<DueTaskRow>();

    for (const task of dueTasksRes.results ?? []) {
      const taskMins = parseHHMMToMinutes(task.due_time);
      if (taskMins === null) continue;
      // Only push tasks due within the last 15 minutes to avoid spamming old overdue items on subscribe
      const diffMins = local.minutesOfDay - taskMins;
      if (diffMins < 0 || diffMins > 15) continue;

      const dedupKey = `task:${userId}:${task.id}:${task.due_date}:${task.due_time}`;
      const claimed = await tryClaimSentKey(env, dedupKey, userId, nowMs);
      if (!claimed) continue;

      await broadcastToUserSubscriptions(
        env,
        subs,
        {
          title: 'Promemoria attività · TaskFlow',
          body: `${task.title} (${task.due_time})`,
          url: '/?view=today',
          tag: `taskflow-${task.id}`,
          renotify: true,
          data: { url: '/?view=today', taskId: task.id },
        },
        vapidKeys
      );
      sentCount += 1;
    }

    const habitsRes = await env.DB.prepare(
      `SELECT id, name, icon, frequency_json, reminders_json, created_at
       FROM user_habits
       WHERE user_id = ?
         AND archived = 0
         AND deleted_at IS NULL
         AND reminders_json != '[]'`
    )
      .bind(userId)
      .all<ActiveHabitRow>();

    for (const habit of habitsRes.results ?? []) {
      if (!isHabitScheduledToday(habit, local.dateISO, local.weekday, timeZone)) continue;

      let reminders: string[] = [];
      try {
        const parsed = JSON.parse(habit.reminders_json) as unknown;
        if (Array.isArray(parsed)) {
          reminders = parsed.filter((r): r is string => typeof r === 'string');
        }
      } catch {
        continue;
      }

      if (reminders.length === 0) continue;

      const checkIn = await env.DB.prepare(
        `SELECT completed FROM user_habit_checkins WHERE user_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1`
      )
        .bind(userId, `${habit.id}:${local.dateISO}`)
        .first<{ completed: number }>();

      if (checkIn?.completed === 1) continue;

      for (const reminder of reminders) {
        const reminderMins = parseHHMMToMinutes(reminder);
        if (reminderMins === null) continue;
        const diffMins = local.minutesOfDay - reminderMins;
        if (diffMins < 0 || diffMins > 15) continue;

        const dedupKey = `habit:${userId}:${habit.id}:${local.dateISO}:${reminder}`;
        const claimed = await tryClaimSentKey(env, dedupKey, userId, nowMs);
        if (!claimed) continue;

        await broadcastToUserSubscriptions(
          env,
          subs,
          {
            title: `${habit.icon} Promemoria abitudine · TaskFlow`,
            body: `${habit.name} (${reminder})`,
            url: '/?view=habits',
            tag: `habit-${habit.id}-${local.dateISO}-${reminder}`,
            renotify: true,
            data: { url: '/?view=habits', habitId: habit.id },
          },
          vapidKeys
        );
        sentCount += 1;
      }
    }
  }

  // Prune dedup entries older than 7 days
  const pruneBefore = nowMs - 7 * 24 * 60 * 60 * 1000;
  await env.DB.prepare(`DELETE FROM push_sent_log WHERE sent_at < ?`)
    .bind(pruneBefore)
    .run();

  return { sentCount };
}
