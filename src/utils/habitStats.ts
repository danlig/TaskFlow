import type { Habit, HabitCheckIn } from '../types/todo';
import { addDaysISO, parseISODate, toISODate } from './dateUtils';

export function getLastNDaysISO(todayISO: string, count: number): string[] {
  const days: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    days.push(addDaysISO(todayISO, -i));
  }
  return days;
}

function getMondayOfWeekISO(isoDate: string): string {
  const d = parseISODate(isoDate);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  return addDaysISO(isoDate, diff);
}

function diffDaysISO(fromISO: string, toISO: string): number {
  const a = parseISODate(fromISO);
  const b = parseISODate(toISO);
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function isHabitScheduledForDate(habit: Habit, isoDate: string): boolean {
  const startISO = habit.frequency.startDate ?? toISODate(new Date(habit.createdAt));
  if (isoDate < startISO) return false;

  const { type } = habit.frequency;
  if (type === 'specific_days') {
    const days = habit.frequency.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 0];
    const weekday = parseISODate(isoDate).getDay();
    return days.includes(weekday);
  }

  if (type === 'interval') {
    const interval = Math.max(1, habit.frequency.intervalDays ?? 1);
    const diff = diffDaysISO(startISO, isoDate);
    return diff >= 0 && diff % interval === 0;
  }

  // times_per_week: can be done on any day of the week
  return true;
}

export function getWeekCompletionCount(
  checkInsByDate: Map<string, HabitCheckIn>,
  isoDate: string
): number {
  const monday = getMondayOfWeekISO(isoDate);
  let count = 0;
  for (let i = 0; i < 7; i++) {
    const d = addDaysISO(monday, i);
    if (checkInsByDate.get(d)?.completed) {
      count += 1;
    }
  }
  return count;
}

export interface HabitStats {
  currentStreak: number;
  bestStreak: number;
  totalCompletions: number;
  totalFocusMinutes: number;
  completionRate30d: number;
}

export function calculateHabitStats(
  habit: Habit,
  checkIns: HabitCheckIn[],
  todayISO: string
): HabitStats {
  const byDate = new Map<string, HabitCheckIn>();
  let totalCompletions = 0;
  let totalFocusMinutes = 0;

  for (const c of checkIns) {
    if (c.habitId !== habit.id) continue;
    byDate.set(c.date, c);
    if (c.completed) totalCompletions += 1;
    totalFocusMinutes += c.focusMinutes ?? 0;
  }

  const startISO = habit.frequency.startDate ?? toISODate(new Date(habit.createdAt));
  const earliestCheckIn = checkIns
    .filter((c) => c.habitId === habit.id && c.completed)
    .reduce((min, c) => (c.date < min ? c.date : min), startISO);
  const scanStart = earliestCheckIn < startISO ? earliestCheckIn : startISO;

  // Completion rate over last 30 days
  let scheduled30 = 0;
  let completed30 = 0;
  for (let i = 0; i < 30; i++) {
    const d = addDaysISO(todayISO, -i);
    if (d < scanStart) break;
    if (habit.frequency.type === 'times_per_week') {
      scheduled30 += 1;
      if (byDate.get(d)?.completed) completed30 += 1;
    } else if (isHabitScheduledForDate(habit, d)) {
      scheduled30 += 1;
      if (byDate.get(d)?.completed) completed30 += 1;
    }
  }
  const completionRate30d =
    habit.frequency.type === 'times_per_week'
      ? Math.min(
          100,
          Math.round(
            (completed30 / Math.max(1, ((habit.frequency.timesPerWeek ?? 3) / 7) * Math.min(30, Math.max(1, scheduled30)))) *
              100
          )
        )
      : scheduled30 > 0
        ? Math.round((completed30 / scheduled30) * 100)
        : 0;

  // Streak calculation:
  // For times_per_week: evaluate week by week, and within each completed/valid week,
  // rest days don't break the streak; streak counts consecutive completed days across consecutive met weeks (or days in current week).
  // Actually, prompt says: "Il conteggio dei giorni consecutivi rispettati rispetto alla frequenza scelta (se imposti 4 volte a settimana, i giorni di riposo non spezzano la serie)."
  // We implement both:
  // - For specific_days / interval: walk backward day-by-day from today (skipping today if not yet done today, and skipping unscheduled rest days). Streak counts completed scheduled days.
  // - For times_per_week: walk backward week-by-week from current week. A past week meets the goal if completions >= timesPerWeek. Current week is still open if remaining days >= missing completions. All completed days across consecutive met weeks (plus current week's completed days if valid) form the streak, and rest days never break it.

  if (habit.frequency.type === 'times_per_week') {
    const targetPerWeek = Math.max(1, Math.min(7, habit.frequency.timesPerWeek ?? 3));
    const currentMonday = getMondayOfWeekISO(todayISO);
    const earliestMonday = getMondayOfWeekISO(scanStart);

    // Forward pass for bestStreak across weeks
    let running = 0;
    let bestStreak = 0;
    let cursorMonday = earliestMonday;
    while (cursorMonday <= currentMonday) {
      let weekDone = 0;
      for (let i = 0; i < 7; i++) {
        const d = addDaysISO(cursorMonday, i);
        if (d > todayISO) break;
        if (byDate.get(d)?.completed) weekDone += 1;
      }

      const isCurrentWeek = cursorMonday === currentMonday;
      if (weekDone >= targetPerWeek) {
        running += weekDone;
        if (running > bestStreak) bestStreak = running;
      } else if (isCurrentWeek) {
        const remainingDaysInWeek = Math.max(0, 6 - diffDaysISO(currentMonday, todayISO));
        if (weekDone + remainingDaysInWeek >= targetPerWeek) {
          running += weekDone;
          if (running > bestStreak) bestStreak = running;
        } else {
          running = weekDone;
        }
      } else {
        running = 0;
      }

      cursorMonday = addDaysISO(cursorMonday, 7);
    }

    // Current streak walking backward week by week
    let currentStreak = 0;
    let backMonday = currentMonday;
    while (backMonday >= earliestMonday) {
      let weekDone = 0;
      for (let i = 0; i < 7; i++) {
        const d = addDaysISO(backMonday, i);
        if (d > todayISO) break;
        if (byDate.get(d)?.completed) weekDone += 1;
      }

      const isCurrentWeek = backMonday === currentMonday;
      if (isCurrentWeek) {
        const remainingDaysInWeek = Math.max(0, 6 - diffDaysISO(currentMonday, todayISO));
        if (weekDone + remainingDaysInWeek >= targetPerWeek) {
          currentStreak += weekDone;
        } else {
          currentStreak = weekDone;
          break;
        }
      } else if (weekDone >= targetPerWeek) {
        currentStreak += weekDone;
      } else {
        break;
      }

      backMonday = addDaysISO(backMonday, -7);
    }

    return {
      currentStreak,
      bestStreak: Math.max(bestStreak, currentStreak),
      totalCompletions,
      totalFocusMinutes,
      completionRate30d,
    };
  }

  // specific_days & interval
  let bestStreak = 0;
  let run = 0;
  const totalDays = Math.max(0, diffDaysISO(scanStart, todayISO));
  for (let i = 0; i <= totalDays; i++) {
    const d = addDaysISO(scanStart, i);
    const done = Boolean(byDate.get(d)?.completed);
    const scheduled = isHabitScheduledForDate(habit, d);

    if (done) {
      run += 1;
      if (run > bestStreak) bestStreak = run;
    } else if (scheduled && d < todayISO) {
      run = 0;
    }
  }

  let currentStreak = 0;
  for (let i = 0; i <= totalDays; i++) {
    const d = addDaysISO(todayISO, -i);
    const done = Boolean(byDate.get(d)?.completed);
    const scheduled = isHabitScheduledForDate(habit, d);

    if (done) {
      currentStreak += 1;
    } else if (scheduled) {
      if (d === todayISO) {
        // Today is still in progress
        continue;
      }
      break;
    }
  }

  return {
    currentStreak,
    bestStreak: Math.max(bestStreak, currentStreak),
    totalCompletions,
    totalFocusMinutes,
    completionRate30d,
  };
}

export interface HeatmapCell {
  date: string;
  level: 0 | 1 | 2 | 3 | 4;
  value: number;
  completed: boolean;
  note: string;
  focusMinutes: number;
  scheduled: boolean;
}

export function buildHabitHeatmap(
  habit: Habit,
  checkIns: HabitCheckIn[],
  todayISO: string,
  weeks = 26
): HeatmapCell[] {
  const byDate = new Map<string, HabitCheckIn>();
  for (const c of checkIns) {
    if (c.habitId === habit.id) byDate.set(c.date, c);
  }

  // Align end of grid to the Sunday of current week so columns are neat Mon..Sun
  const currentMonday = getMondayOfWeekISO(todayISO);
  const startDate = addDaysISO(currentMonday, -(weeks - 1) * 7);
  const endDate = addDaysISO(currentMonday, 6);
  const totalDays = diffDaysISO(startDate, endDate) + 1;

  const cells: HeatmapCell[] = [];
  for (let i = 0; i < totalDays; i++) {
    const date = addDaysISO(startDate, i);
    const c = byDate.get(date);
    const value = c?.value ?? 0;
    const completed = Boolean(c?.completed);
    const ratio =
      habit.goalType === 'binary'
        ? completed
          ? 1
          : 0
        : Math.min(1.5, value / Math.max(1, habit.targetValue));

    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (completed || ratio >= 1) {
      level = ratio > 1.2 ? 4 : 4;
      if (habit.goalType === 'quantitative' && value < habit.targetValue) {
        level = 3;
      }
    } else if (ratio >= 0.66) {
      level = 3;
    } else if (ratio >= 0.33) {
      level = 2;
    } else if (value > 0) {
      level = 1;
    }

    cells.push({
      date,
      level,
      value,
      completed,
      note: c?.note ?? '',
      focusMinutes: c?.focusMinutes ?? 0,
      scheduled: isHabitScheduledForDate(habit, date),
    });
  }

  return cells;
}
