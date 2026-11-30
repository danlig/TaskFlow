import { describe, expect, it } from 'vitest';
import type { Task } from '../../types/todo';
import { getMatchedSearchTasks } from '../searchUtils';

function makeTask(id: string, title: string, isCompleted: boolean, description = ''): Task {
  return {
    id,
    title,
    description,
    projectId: 'inbox',
    sectionId: null,
    parentId: null,
    priority: 4,
    dueDate: null,
    dueTime: null,
    recurrence: null,
    labelIds: [],
    isCompleted,
    completedAt: isCompleted ? 1000 : null,
    order: 0,
    notifiedAt: null,
    createdAt: 1000,
  };
}

describe('getMatchedSearchTasks', () => {
  it('places unchecked tasks before completed tasks when searching', () => {
    const tasks: Task[] = [
      makeTask('1', 'Report mensile vecchio', true),
      makeTask('2', 'Report Q4 urgente', false),
      makeTask('3', 'Archivio report', true),
      makeTask('4', 'Invia report cliente', false),
    ];

    const results = getMatchedSearchTasks(tasks, 'report');
    expect(results.map((t) => t.id)).toEqual(['2', '4', '1', '3']);
  });

  it('does not let completed tasks crowd out unchecked tasks within the 12-item limit', () => {
    const tasks: Task[] = [
      ...Array.from({ length: 12 }, (_, i) => makeTask(`done-${i}`, `Task alpha ${i}`, true)),
      makeTask('open-1', 'Task alpha attivo', false),
    ];

    const results = getMatchedSearchTasks(tasks, 'alpha');
    expect(results).toHaveLength(12);
    expect(results[0].id).toBe('open-1');
    expect(results[0].isCompleted).toBe(false);
  });

  it('returns only unchecked tasks when query is empty', () => {
    const tasks: Task[] = [
      makeTask('1', 'Completata', true),
      makeTask('2', 'Da fare', false),
    ];

    const results = getMatchedSearchTasks(tasks, '   ');
    expect(results.map((t) => t.id)).toEqual(['2']);
  });
});
