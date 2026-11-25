import type { RecurrenceRule } from '../types/todo';
import { parseISODate, toISODate } from './dateUtils';

const WEEKDAY_NAMES_IT = [
  'domenica',
  'lunedì',
  'martedì',
  'mercoledì',
  'giovedì',
  'venerdì',
  'sabato',
];

function daysInMonth(year: number, monthIndexZero: number): number {
  return new Date(year, monthIndexZero + 1, 0).getDate();
}

export function getNextOccurrence(currentDueDate: string, rule: RecurrenceRule): string {
  const interval = Math.max(1, Math.floor(rule.interval || 1));
  const base = parseISODate(currentDueDate);

  switch (rule.type) {
    case 'daily': {
      base.setDate(base.getDate() + interval);
      return toISODate(base);
    }

    case 'weekly': {
      if (rule.daysOfWeek && rule.daysOfWeek.length > 0) {
        const sortedDays = [...new Set(rule.daysOfWeek)].sort((a, b) => a - b);
        const currentDow = base.getDay();
        const nextSameWeek = sortedDays.find((dow) => dow > currentDow);
        if (nextSameWeek !== undefined) {
          base.setDate(base.getDate() + (nextSameWeek - currentDow));
          return toISODate(base);
        }
        // Wrap to the first selected day after `interval` weeks
        const firstDow = sortedDays[0];
        const daysToNextWeekStart = 7 - currentDow;
        const extraWeeks = (interval - 1) * 7;
        base.setDate(base.getDate() + daysToNextWeekStart + extraWeeks + firstDow);
        return toISODate(base);
      }
      base.setDate(base.getDate() + 7 * interval);
      return toISODate(base);
    }

    case 'monthly': {
      const targetDay = base.getDate();
      const totalMonths = base.getFullYear() * 12 + base.getMonth() + interval;
      const targetYear = Math.floor(totalMonths / 12);
      const targetMonth = totalMonths % 12;
      const maxDay = daysInMonth(targetYear, targetMonth);
      const next = new Date(targetYear, targetMonth, Math.min(targetDay, maxDay));
      return toISODate(next);
    }

    case 'yearly': {
      const targetYear = base.getFullYear() + interval;
      const targetMonth = base.getMonth();
      const maxDay = daysInMonth(targetYear, targetMonth);
      const next = new Date(targetYear, targetMonth, Math.min(base.getDate(), maxDay));
      return toISODate(next);
    }
  }
}

export function formatRecurrenceItalian(rule: RecurrenceRule): string {
  const interval = Math.max(1, Math.floor(rule.interval || 1));
  switch (rule.type) {
    case 'daily':
      return interval === 1 ? 'Ogni giorno' : `Ogni ${interval} giorni`;
    case 'weekly':
      if (rule.daysOfWeek && rule.daysOfWeek.length > 0) {
        const names = [...new Set(rule.daysOfWeek)]
          .sort((a, b) => a - b)
          .map((d) => WEEKDAY_NAMES_IT[d] ?? '');
        const prefix = interval === 1 ? 'Ogni' : `Ogni ${interval} settimane (${names.join(', ')})`;
        return interval === 1 ? `${prefix} ${names.join(', ')}` : prefix;
      }
      return interval === 1 ? 'Ogni settimana' : `Ogni ${interval} settimane`;
    case 'monthly':
      return interval === 1 ? 'Ogni mese' : `Ogni ${interval} mesi`;
    case 'yearly':
      return interval === 1 ? 'Ogni anno' : `Ogni ${interval} anni`;
  }
}
