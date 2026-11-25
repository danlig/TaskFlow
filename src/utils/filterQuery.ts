import type { Label, Project, Task } from '../types/todo';
import { addDaysISO, isOverdue, toISODate } from './dateUtils';

function evaluateTerm(
  rawTerm: string,
  task: Task,
  projectsById: Map<string, Project>,
  labelsById: Map<string, Label>,
  now: Date
): boolean {
  let term = rawTerm.trim().toLowerCase();
  if (!term) return true;

  let negated = false;
  if (term.startsWith('!')) {
    negated = true;
    term = term.slice(1).trim();
  }

  const today = toISODate(now);
  const tomorrow = addDaysISO(today, 1);
  const plus7 = addDaysISO(today, 7);

  let result = false;

  if (term === 'tutti' || term === 'tutte' || term === '*') {
    result = true;
  } else if (/^p[1-4]$/.test(term)) {
    result = task.priority === Number(term[1]);
  } else if (term === 'oggi') {
    result = task.dueDate === today;
  } else if (term === 'domani') {
    result = task.dueDate === tomorrow;
  } else if (term === 'scaduti' || term === 'scadute' || term === 'in ritardo') {
    result = isOverdue(task.dueDate, task.dueTime, now);
  } else if (term === 'senza data') {
    result = task.dueDate === null;
  } else if (term === 'prossimi 7 giorni' || term === '7 giorni') {
    result = task.dueDate !== null && task.dueDate >= today && task.dueDate <= plus7;
  } else if (term === 'ricorrente' || term === 'ricorrenti') {
    result = task.recurrence !== null;
  } else if (term.startsWith('#')) {
    const projName = term.slice(1).trim();
    const proj = projectsById.get(task.projectId);
    result = proj ? proj.name.toLowerCase() === projName : false;
  } else if (term.startsWith('@')) {
    const lblName = term.slice(1).trim();
    result = task.labelIds.some((lid) => labelsById.get(lid)?.name.toLowerCase() === lblName);
  } else {
    // Fallback text match in title/description
    result =
      task.title.toLowerCase().includes(term) || task.description.toLowerCase().includes(term);
  }

  return negated ? !result : result;
}

export function evaluateFilterQuery(
  query: string,
  task: Task,
  projectsById: Map<string, Project>,
  labelsById: Map<string, Label>,
  now: Date = new Date()
): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;

  // Split OR groups (`|`), then AND terms (`&`)
  const orGroups = trimmed.split('|').map((g) => g.trim()).filter(Boolean);
  if (orGroups.length === 0) return false;

  return orGroups.some((group) => {
    const andTerms = group.split('&').map((t) => t.trim()).filter(Boolean);
    return andTerms.every((term) => evaluateTerm(term, task, projectsById, labelsById, now));
  });
}
