import type { Task } from '../types/todo';

/**
 * Filters tasks for the Ctrl+K search modal, always placing unchecked
 * (incomplete) tasks before completed ones while preserving relative order.
 */
export function getMatchedSearchTasks(tasks: Task[], rawQuery: string): Task[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return tasks.filter((t) => !t.isCompleted).slice(0, 6);

  const incomplete: Task[] = [];
  const completed: Task[] = [];
  for (const t of tasks) {
    if (
      t.title.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q)
    ) {
      if (t.isCompleted) {
        completed.push(t);
      } else {
        incomplete.push(t);
      }
    }
  }
  return [...incomplete, ...completed].slice(0, 12);
}
