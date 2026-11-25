const MONTHS_SHORT_IT = [
  'gen',
  'feb',
  'mar',
  'apr',
  'mag',
  'giu',
  'lug',
  'ago',
  'set',
  'ott',
  'nov',
  'dic',
];

const WEEKDAYS_SHORT_IT = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const WEEKDAYS_FULL_IT = [
  'Domenica',
  'Lunedì',
  'Martedì',
  'Mercoledì',
  'Giovedì',
  'Venerdì',
  'Sabato',
];

export function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDaysISO(iso: string, days: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function getTodayISO(now: Date = new Date()): string {
  return toISODate(now);
}

export function isOverdue(dueDate: string | null, dueTime: string | null, now: Date = new Date()): boolean {
  if (!dueDate) return false;
  const today = toISODate(now);
  if (dueDate < today) return true;
  if (dueDate > today) return false;
  if (!dueTime) return false;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return dueTime < `${hh}:${mm}`;
}

export function formatDueDateLabel(
  dueDate: string | null,
  dueTime: string | null,
  now: Date = new Date()
): { text: string; tone: 'overdue' | 'today' | 'tomorrow' | 'upcoming' } {
  if (!dueDate) {
    return { text: '', tone: 'upcoming' };
  }
  const today = toISODate(now);
  const tomorrow = addDaysISO(today, 1);
  const yesterday = addDaysISO(today, -1);

  let datePart: string;
  let tone: 'overdue' | 'today' | 'tomorrow' | 'upcoming' = 'upcoming';

  if (dueDate < today) {
    tone = 'overdue';
    if (dueDate === yesterday) {
      datePart = 'Ieri';
    } else {
      const d = parseISODate(dueDate);
      datePart = `${d.getDate()} ${MONTHS_SHORT_IT[d.getMonth()]}`;
      if (d.getFullYear() !== now.getFullYear()) {
        datePart += ` ${d.getFullYear()}`;
      }
    }
  } else if (dueDate === today) {
    tone = isOverdue(dueDate, dueTime, now) ? 'overdue' : 'today';
    datePart = 'Oggi';
  } else if (dueDate === tomorrow) {
    tone = 'tomorrow';
    datePart = 'Domani';
  } else {
    const d = parseISODate(dueDate);
    const diffDays = Math.round((d.getTime() - parseISODate(today).getTime()) / 86_400_000);
    if (diffDays <= 6) {
      const wd = WEEKDAYS_FULL_IT[d.getDay()];
      datePart = wd;
    } else {
      datePart = `${d.getDate()} ${MONTHS_SHORT_IT[d.getMonth()]}`;
      if (d.getFullYear() !== now.getFullYear()) {
        datePart += ` ${d.getFullYear()}`;
      }
    }
  }

  return {
    text: dueTime ? `${datePart} ${dueTime}` : datePart,
    tone,
  };
}

export function formatUpcomingHeading(iso: string, now: Date = new Date()): string {
  const today = toISODate(now);
  const tomorrow = addDaysISO(today, 1);
  const d = parseISODate(iso);
  const base = `${d.getDate()} ${MONTHS_SHORT_IT[d.getMonth()]}`;
  const weekday = WEEKDAYS_FULL_IT[d.getDay()];

  if (iso === today) return `${base} · Oggi · ${weekday}`;
  if (iso === tomorrow) return `${base} · Domani · ${weekday}`;
  return `${base} · ${weekday}`;
}

export function getWeekdayShort(iso: string): string {
  return WEEKDAYS_SHORT_IT[parseISODate(iso).getDay()];
}

export function formatCompletedDayHeading(timestamp: number, now: Date = new Date()): string {
  const d = new Date(timestamp);
  const iso = toISODate(d);
  const today = toISODate(now);
  const yesterday = addDaysISO(today, -1);
  if (iso === today) return 'Oggi';
  if (iso === yesterday) return 'Ieri';
  return `${d.getDate()} ${MONTHS_SHORT_IT[d.getMonth()]} ${d.getFullYear()} · ${WEEKDAYS_FULL_IT[d.getDay()]}`;
}
