import type { Task } from '../types/todo';

const QUICK_PATTERNS = /\b(chiama|call|telefonat|email|mail|messaggio|scrivi|rispondi|invia|paga|bonifico|veloce|rapido|spesa|latte)\b/i;
const MEETING_PATTERNS = /\b(riunione|meeting|call con|colloquio|review|revisione|allineamento|demo|presentazione)\b/i;
const DEEP_PATTERNS = /\b(report|documento|studio|studia|progetto|sviluppo|implementa|design|analisi|pianifica|scrittura|articolo|prepara)\b/i;

/**
 * Computes an estimated duration in minutes (multiples of 15, clamped 15..240)
 * when the task does not already define `estimatedMinutes`.
 */
export function estimateTaskDurationMinutes(
  task: Pick<Task, 'title' | 'priority' | 'estimatedMinutes'>,
  incompleteSubtasks = 0
): number {
  if (
    typeof task.estimatedMinutes === 'number' &&
    Number.isFinite(task.estimatedMinutes) &&
    task.estimatedMinutes >= 5
  ) {
    return task.estimatedMinutes;
  }

  let base: number;
  if (DEEP_PATTERNS.test(task.title)) {
    base = 90;
  } else if (MEETING_PATTERNS.test(task.title)) {
    base = 60;
  } else if (QUICK_PATTERNS.test(task.title)) {
    base = 15;
  } else {
    switch (task.priority) {
      case 1:
        base = 60;
        break;
      case 2:
        base = 45;
        break;
      default:
        base = 30;
        break;
    }
  }

  const subtaskExtra = Math.max(0, incompleteSubtasks) * 15;
  const total = base + subtaskExtra;
  const rounded = Math.round(total / 15) * 15;
  return Math.max(15, Math.min(240, rounded));
}

export function formatDurationMinutes(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function addMinutesToHHMM(hhmm: string, mins: number): string {
  const [hStr, mStr] = hhmm.split(':');
  const startTotal = Number(hStr) * 60 + Number(mStr);
  const endTotal = Math.min(23 * 60 + 59, Math.max(0, startTotal + mins));
  const eh = Math.floor(endTotal / 60);
  const em = endTotal % 60;
  return `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
}
