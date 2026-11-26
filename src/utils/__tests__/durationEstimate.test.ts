import { describe, expect, it } from 'vitest';
import {
  addMinutesToHHMM,
  estimateTaskDurationMinutes,
  formatDurationMinutes,
} from '../durationEstimate';

describe('durationEstimate', () => {
  it('uses explicit estimatedMinutes when already set', () => {
    expect(
      estimateTaskDurationMinutes({
        title: 'Quick email',
        priority: 4,
        estimatedMinutes: 75,
      })
    ).toBe(75);
  });

  it('estimates shorter duration for quick keywords and longer for deep work', () => {
    expect(
      estimateTaskDurationMinutes({ title: 'Chiama Marco', priority: 4, estimatedMinutes: null })
    ).toBe(15);
    expect(
      estimateTaskDurationMinutes({ title: 'Prepara report mensile', priority: 3, estimatedMinutes: null })
    ).toBe(90);
    expect(
      estimateTaskDurationMinutes({ title: 'Attività generica P1', priority: 1, estimatedMinutes: null }, 2)
    ).toBe(90);
  });

  it('formats durations and computes end times cleanly', () => {
    expect(formatDurationMinutes(45)).toBe('45m');
    expect(formatDurationMinutes(60)).toBe('1h');
    expect(formatDurationMinutes(90)).toBe('1h 30m');
    expect(addMinutesToHHMM('09:30', 45)).toBe('10:15');
  });
});
