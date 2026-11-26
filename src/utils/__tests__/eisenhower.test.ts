import { describe, expect, it } from 'vitest';
import type { Task } from '../../types/todo';
import {
  classifyTaskQuadrant,
  getDefaultsForNewQuadrantTask,
  getTaskPatchForQuadrant,
} from '../eisenhower';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    title: 'Task',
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

describe('eisenhower matrix helpers', () => {
  const today = '2026-11-26';

  it('classifies tasks into Q1-Q4 based on priority and urgency horizon', () => {
    expect(classifyTaskQuadrant(makeTask({ priority: 1, dueDate: '2026-11-26' }), today, 2)).toBe('q1');
    expect(classifyTaskQuadrant(makeTask({ priority: 2, dueDate: '2026-11-28' }), today, 2)).toBe('q1');
    expect(classifyTaskQuadrant(makeTask({ priority: 2, dueDate: '2026-12-05' }), today, 2)).toBe('q2');
    expect(classifyTaskQuadrant(makeTask({ priority: 1, dueDate: null }), today, 2)).toBe('q2');
    expect(classifyTaskQuadrant(makeTask({ priority: 3, dueDate: '2026-11-25' }), today, 2)).toBe('q3');
    expect(classifyTaskQuadrant(makeTask({ priority: 4, dueDate: null }), today, 2)).toBe('q4');
  });

  it('computes minimal patch when dragging a task across quadrants', () => {
    // Q4 -> Q1: upgrades priority to 2 and sets dueDate to today
    const q4Task = makeTask({ priority: 4, dueDate: null });
    expect(getTaskPatchForQuadrant(q4Task, 'q1', today, 2)).toEqual({
      priority: 2,
      dueDate: today,
    });

    // Q1 (P1, today) -> Q2: keeps P1 and clears urgent dueDate
    const q1Task = makeTask({ priority: 1, dueDate: today, dueTime: '10:00' });
    expect(getTaskPatchForQuadrant(q1Task, 'q2', today, 2)).toEqual({
      dueDate: null,
      dueTime: null,
    });

    // Q2 (P2, null) -> Q3: lowers priority to 3 and sets dueDate to today
    const q2Task = makeTask({ priority: 2, dueDate: null });
    expect(getTaskPatchForQuadrant(q2Task, 'q3', today, 2)).toEqual({
      priority: 3,
      dueDate: today,
    });
  });

  it('provides sensible defaults when creating a new task inside a quadrant', () => {
    expect(getDefaultsForNewQuadrantTask('q1', today, 2)).toEqual({ priority: 2, dueDate: today });
    expect(getDefaultsForNewQuadrantTask('q2', today, 2)).toEqual({
      priority: 2,
      dueDate: '2026-11-30',
    });
    expect(getDefaultsForNewQuadrantTask('q3', today, 2)).toEqual({ priority: 3, dueDate: today });
    expect(getDefaultsForNewQuadrantTask('q4', today, 2)).toEqual({ priority: 3, dueDate: null });
  });
});
