import { describe, expect, it } from 'vitest';
import type { Task } from '../../types/todo';
import { formatTasksForClipboard } from '../clipboard';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    title: 'Attività test',
    description: '',
    projectId: 'inbox',
    sectionId: null,
    parentId: null,
    priority: 4,
    dueDate: null,
    dueTime: null,
    recurrence: null,
    labelIds: [],
    isCompleted: false,
    completedAt: null,
    order: 0,
    notifiedAt: null,
    createdAt: 1000,
    ...overrides,
  };
}

describe('formatTasksForClipboard', () => {
  it('formats tasks with descriptions, priority, due date, and completion checkbox', () => {
    const text = formatTasksForClipboard('In corso', [
      makeTask({
        id: '1',
        title: 'Scrivere documentazione',
        description: 'Coprire API sync\nAggiungere esempi',
        priority: 1,
        dueDate: '2026-11-26',
        dueTime: '15:00',
      }),
      makeTask({
        id: '2',
        title: 'Test unitari',
        description: '',
        isCompleted: true,
      }),
    ]);

    expect(text).toBe(
      [
        '## In corso (2)',
        '- [ ] Scrivere documentazione (P1 · 2026-11-26 15:00)',
        '  Coprire API sync',
        '  Aggiungere esempi',
        '- [x] Test unitari',
      ].join('\n')
    );
  });

  it('handles empty task lists', () => {
    expect(formatTasksForClipboard('Vuota', [])).toBe('## Vuota (0)\nNessuna attività.');
  });
});
