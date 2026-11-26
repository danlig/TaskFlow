import type { Priority, Task } from '../types/todo';
import { addDaysISO } from './dateUtils';

export type EisenhowerQuadrant = 'q1' | 'q2' | 'q3' | 'q4';

export interface QuadrantMeta {
  id: EisenhowerQuadrant;
  title: string;
  subtitle: string;
  badge: string;
  accentColor: string;
  bgTintClass: string;
  borderClass: string;
}

export const EISENHOWER_QUADRANTS: readonly QuadrantMeta[] = [
  {
    id: 'q1',
    title: 'Fai subito',
    subtitle: 'Urgente e Importante (P1/P2 · scadenza vicina)',
    badge: 'Q1',
    accentColor: '#DC4C3E',
    bgTintClass: 'bg-[#DC4C3E]/[0.04] dark:bg-[#DC4C3E]/[0.08]',
    borderClass: 'border-[#DC4C3E]/30',
  },
  {
    id: 'q2',
    title: 'Pianifica',
    subtitle: 'Non urgente ma Importante (P1/P2 · oltre orizzonte)',
    badge: 'Q2',
    accentColor: '#246FE0',
    bgTintClass: 'bg-[#246FE0]/[0.04] dark:bg-[#246FE0]/[0.08]',
    borderClass: 'border-[#246FE0]/30',
  },
  {
    id: 'q3',
    title: 'Delega',
    subtitle: 'Urgente ma Meno importante (P3/P4 · scadenza vicina)',
    badge: 'Q3',
    accentColor: '#EB8909',
    bgTintClass: 'bg-[#EB8909]/[0.04] dark:bg-[#EB8909]/[0.08]',
    borderClass: 'border-[#EB8909]/30',
  },
  {
    id: 'q4',
    title: 'Elimina / Posticipa',
    subtitle: 'Non urgente e Non importante (P3/P4 · oltre orizzonte)',
    badge: 'Q4',
    accentColor: '#808080',
    bgTintClass: 'bg-[#808080]/[0.04] dark:bg-[#808080]/[0.08]',
    borderClass: 'border-[#808080]/30',
  },
];

export function classifyTaskQuadrant(
  task: Task,
  todayISO: string,
  urgencyDays = 2
): EisenhowerQuadrant {
  const cutoffISO = addDaysISO(todayISO, Math.max(0, urgencyDays));
  const isImportant = task.priority <= 2;
  const isUrgent = task.dueDate !== null && task.dueDate <= cutoffISO;

  if (isImportant && isUrgent) return 'q1';
  if (isImportant && !isUrgent) return 'q2';
  if (!isImportant && isUrgent) return 'q3';
  return 'q4';
}

export function getTaskPatchForQuadrant(
  task: Task,
  target: EisenhowerQuadrant,
  todayISO: string,
  urgencyDays = 2
): Partial<Task> {
  const cutoffISO = addDaysISO(todayISO, Math.max(0, urgencyDays));
  const targetImportant = target === 'q1' || target === 'q2';
  const targetUrgent = target === 'q1' || target === 'q3';

  const patch: Partial<Task> = {};

  if (targetImportant && task.priority > 2) {
    patch.priority = 2;
  } else if (!targetImportant && task.priority <= 2) {
    patch.priority = 3;
  }

  const currentlyUrgent = task.dueDate !== null && task.dueDate <= cutoffISO;
  if (targetUrgent && !currentlyUrgent) {
    patch.dueDate = todayISO;
  } else if (!targetUrgent && currentlyUrgent) {
    patch.dueDate = null;
    patch.dueTime = null;
  }

  return patch;
}

export function getDefaultsForNewQuadrantTask(
  quadrant: EisenhowerQuadrant,
  todayISO: string,
  urgencyDays = 2
): { priority: Priority; dueDate: string | null } {
  const priority: Priority = quadrant === 'q1' || quadrant === 'q2' ? 2 : 3;
  const dueDate: string | null =
    quadrant === 'q1' || quadrant === 'q3'
      ? todayISO
      : quadrant === 'q2'
        ? addDaysISO(todayISO, Math.max(3, urgencyDays + 2))
        : null;
  return { priority, dueDate };
}
