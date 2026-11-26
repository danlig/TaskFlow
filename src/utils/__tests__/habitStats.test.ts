import { describe, expect, it } from 'vitest';
import type { Habit, HabitCheckIn } from '../../types/todo';
import { buildHabitHeatmap, calculateHabitStats, isHabitScheduledForDate } from '../habitStats';

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'h1',
    name: 'Acqua',
    description: '',
    icon: '💧',
    color: '#14AAF5',
    frequency: { type: 'specific_days', daysOfWeek: [1, 2, 3, 4, 5, 6, 0], startDate: '2026-11-01' },
    goalType: 'binary',
    targetValue: 1,
    stepValue: 1,
    unit: '',
    autoLog: false,
    reminders: [],
    timeOfDay: 'morning',
    archived: false,
    order: 0,
    createdAt: new Date('2026-11-01T08:00:00Z').getTime(),
    ...overrides,
  };
}

function makeCheckIn(habitId: string, date: string, completed = true, value = 1, focusMinutes = 0): HabitCheckIn {
  return {
    id: `${habitId}:${date}`,
    habitId,
    date,
    value,
    completed,
    note: '',
    focusMinutes,
    updatedAt: 1000,
  };
}

describe('habitStats', () => {
  it('checks scheduling for specific days and interval', () => {
    const monThu = makeHabit({
      frequency: { type: 'specific_days', daysOfWeek: [1, 4], startDate: '2026-11-23' },
    });
    expect(isHabitScheduledForDate(monThu, '2026-11-23')).toBe(true); // Monday
    expect(isHabitScheduledForDate(monThu, '2026-11-24')).toBe(false); // Tuesday
    expect(isHabitScheduledForDate(monThu, '2026-11-26')).toBe(true); // Thursday

    const everyTwoDays = makeHabit({
      frequency: { type: 'interval', intervalDays: 2, startDate: '2026-11-20' },
    });
    expect(isHabitScheduledForDate(everyTwoDays, '2026-11-20')).toBe(true);
    expect(isHabitScheduledForDate(everyTwoDays, '2026-11-21')).toBe(false);
    expect(isHabitScheduledForDate(everyTwoDays, '2026-11-22')).toBe(true);
  });

  it('skips unscheduled rest days without breaking streak for specific_days', () => {
    // Scheduled Mon (23) and Thu (26)
    const habit = makeHabit({
      frequency: { type: 'specific_days', daysOfWeek: [1, 4], startDate: '2026-11-16' },
    });
    const checkIns = [
      makeCheckIn('h1', '2026-11-16'), // Mon
      makeCheckIn('h1', '2026-11-19'), // Thu
      makeCheckIn('h1', '2026-11-23'), // Mon
      makeCheckIn('h1', '2026-11-26'), // Thu (today)
    ];

    const stats = calculateHabitStats(habit, checkIns, '2026-11-26');
    expect(stats.currentStreak).toBe(4);
    expect(stats.bestStreak).toBe(4);
    expect(stats.totalCompletions).toBe(4);
  });

  it('does not break streak on rest days for times_per_week when quota is met', () => {
    const habit = makeHabit({
      frequency: { type: 'times_per_week', timesPerWeek: 4, startDate: '2026-11-16' },
    });
    // Week 1 (Nov 16-22): 4 completions
    // Week 2 (Nov 23-29): 2 completions so far on Thu Nov 26 (still 3 days left: Fri, Sat, Sun -> quota achievable!)
    const checkIns = [
      makeCheckIn('h1', '2026-11-16'),
      makeCheckIn('h1', '2026-11-17'),
      makeCheckIn('h1', '2026-11-19'),
      makeCheckIn('h1', '2026-11-21'),
      makeCheckIn('h1', '2026-11-23'),
      makeCheckIn('h1', '2026-11-25'),
    ];

    const stats = calculateHabitStats(habit, checkIns, '2026-11-26');
    expect(stats.currentStreak).toBe(6);
    expect(stats.bestStreak).toBe(6);
  });

  it('builds heatmap intensity levels for quantitative goals', () => {
    const habit = makeHabit({
      goalType: 'quantitative',
      targetValue: 2000,
      stepValue: 250,
      unit: 'ml',
    });
    const checkIns = [
      makeCheckIn('h1', '2026-11-24', false, 500, 0),
      makeCheckIn('h1', '2026-11-25', false, 1500, 0),
      makeCheckIn('h1', '2026-11-26', true, 2000, 30),
    ];

    const cells = buildHabitHeatmap(habit, checkIns, '2026-11-26', 4);
    const c24 = cells.find((c) => c.date === '2026-11-24')!;
    const c25 = cells.find((c) => c.date === '2026-11-25')!;
    const c26 = cells.find((c) => c.date === '2026-11-26')!;

    expect(c24.level).toBe(1);
    expect(c25.level).toBe(3);
    expect(c26.level).toBe(4);
    expect(c26.focusMinutes).toBe(30);
  });
});
