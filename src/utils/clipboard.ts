import { PRIORITY_CONFIG, type Task } from '../types/todo';

export function formatTasksForClipboard(groupTitle: string, tasks: Task[]): string {
  const header = `## ${groupTitle} (${tasks.length})`;
  if (tasks.length === 0) {
    return `${header}\nNessuna attività.`;
  }

  const lines: string[] = [header];
  for (const t of tasks) {
    const mark = t.isCompleted ? 'x' : ' ';
    const meta: string[] = [];
    if (t.priority < 4) meta.push(PRIORITY_CONFIG[t.priority].shortLabel);
    if (t.dueDate) meta.push(t.dueTime ? `${t.dueDate} ${t.dueTime}` : t.dueDate);
    const suffix = meta.length > 0 ? ` (${meta.join(' · ')})` : '';
    lines.push(`- [${mark}] ${t.title}${suffix}`);

    const desc = t.description.trim();
    if (desc) {
      for (const descLine of desc.split(/\r?\n/)) {
        lines.push(`  ${descLine}`);
      }
    }
  }

  return lines.join('\n');
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
