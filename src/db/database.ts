import Dexie, { type Table } from 'dexie';
import {
  INBOX_PROJECT_ID,
  type AppSettings,
  type Label,
  type Priority,
  type Project,
  type RecurrenceRule,
  type SavedFilter,
  type Section,
  type Task,
} from '../types/todo';
import { getTodayISO } from '../utils/dateUtils';
import { getNextOccurrence } from '../utils/recurrence';

export class TodoDatabase extends Dexie {
  projects!: Table<Project, string>;
  sections!: Table<Section, string>;
  tasks!: Table<Task, string>;
  labels!: Table<Label, string>;
  filters!: Table<SavedFilter, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('taskflow_local_db');
    this.version(1).stores({
      projects: 'id, order, isFavorite, isInbox',
      sections: 'id, projectId, order',
      tasks: 'id, projectId, sectionId, parentId, dueDate, isCompleted, order, *labelIds',
      labels: 'id, name, order, isFavorite',
      filters: 'id, order, isFavorite',
      settings: 'id',
    });
  }
}

export const db = new TodoDatabase();

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  projectId?: string;
  sectionId?: string | null;
  parentId?: string | null;
  priority?: Priority;
  dueDate?: string | null;
  dueTime?: string | null;
  recurrence?: RecurrenceRule | null;
  labelIds?: string[];
  isSample?: boolean;
}

export async function createTask(input: CreateTaskInput): Promise<Task> {
  const existing = await db.tasks
    .where('projectId')
    .equals(input.projectId ?? INBOX_PROJECT_ID)
    .toArray();
  const maxOrder = existing.reduce((max, t) => Math.max(max, t.order), -1);

  const task: Task = {
    id: createId(),
    title: input.title.trim(),
    description: input.description?.trim() ?? '',
    projectId: input.projectId ?? INBOX_PROJECT_ID,
    sectionId: input.sectionId ?? null,
    parentId: input.parentId ?? null,
    priority: input.priority ?? 4,
    dueDate: input.dueDate ?? null,
    dueTime: input.dueTime ?? null,
    recurrence: input.recurrence ?? null,
    labelIds: input.labelIds ?? [],
    isCompleted: false,
    completedAt: null,
    order: maxOrder + 1,
    notifiedAt: null,
    createdAt: Date.now(),
    isSample: input.isSample,
  };

  await db.tasks.add(task);
  return task;
}

export async function updateTask(id: string, changes: Partial<Task>): Promise<void> {
  const patch: Partial<Task> = { ...changes };
  if (changes.dueDate !== undefined || changes.dueTime !== undefined) {
    patch.notifiedAt = null;
  }
  await db.tasks.update(id, patch);
}

export async function deleteTaskWithSubtasks(id: string): Promise<Task[]> {
  const deleted: Task[] = [];
  await db.transaction('rw', db.tasks, async () => {
    const collect = async (targetId: string) => {
      const task = await db.tasks.get(targetId);
      if (!task) return;
      deleted.push(task);
      const children = await db.tasks.where('parentId').equals(targetId).toArray();
      for (const child of children) {
        await collect(child.id);
      }
    };
    await collect(id);
    if (deleted.length > 0) {
      await db.tasks.bulkDelete(deleted.map((t) => t.id));
    }
  });
  return deleted;
}

export async function restoreTasks(tasks: Task[]): Promise<void> {
  if (tasks.length === 0) return;
  await db.tasks.bulkPut(tasks);
}

export interface ToggleCompletionResult {
  previousTask: Task;
  nextOccurrenceId?: string;
}

export async function toggleTaskCompletion(id: string): Promise<ToggleCompletionResult | null> {
  const task = await db.tasks.get(id);
  if (!task) return null;

  const previousTask: Task = { ...task };

  if (!task.isCompleted) {
    const now = Date.now();
    // If the task is recurring and not a subtask (or even if it is), create next occurrence or advance
    let nextOccurrenceId: string | undefined;

    await db.transaction('rw', db.tasks, async () => {
      await db.tasks.update(id, {
        isCompleted: true,
        completedAt: now,
      });

      if (task.recurrence) {
        const baseDate = task.dueDate ?? getTodayISO();
        const nextDueDate = getNextOccurrence(baseDate, task.recurrence);
        const nextTask: Task = {
          ...task,
          id: createId(),
          dueDate: nextDueDate,
          isCompleted: false,
          completedAt: null,
          notifiedAt: null,
          createdAt: now + 1,
        };
        await db.tasks.add(nextTask);
        nextOccurrenceId = nextTask.id;
      }
    });

    return { previousTask, nextOccurrenceId };
  } else {
    await db.tasks.update(id, {
      isCompleted: false,
      completedAt: null,
    });
    return { previousTask };
  }
}

export async function undoToggleCompletion(result: ToggleCompletionResult): Promise<void> {
  await db.transaction('rw', db.tasks, async () => {
    await db.tasks.put(result.previousTask);
    if (result.nextOccurrenceId) {
      await db.tasks.delete(result.nextOccurrenceId);
    }
  });
}

export async function reorderTasks(
  updates: Array<{ id: string; order: number; sectionId?: string | null }>
): Promise<void> {
  await db.transaction('rw', db.tasks, async () => {
    for (const u of updates) {
      const patch: Partial<Task> = { order: u.order };
      if (u.sectionId !== undefined) {
        patch.sectionId = u.sectionId;
      }
      await db.tasks.update(u.id, patch);
    }
  });
}

export async function rescheduleOverdueToToday(
  taskIds: string[],
  todayISO: string
): Promise<Array<{ id: string; prevDueDate: string | null }>> {
  const snapshots: Array<{ id: string; prevDueDate: string | null }> = [];
  await db.transaction('rw', db.tasks, async () => {
    for (const id of taskIds) {
      const t = await db.tasks.get(id);
      if (t) {
        snapshots.push({ id: t.id, prevDueDate: t.dueDate });
        await db.tasks.update(id, { dueDate: todayISO, notifiedAt: null });
      }
    }
  });
  return snapshots;
}

export async function createProject(input: {
  name: string;
  color: string;
  isFavorite?: boolean;
  viewMode?: 'list' | 'board';
}): Promise<Project> {
  const all = await db.projects.toArray();
  const maxOrder = all.reduce((m, p) => Math.max(m, p.order), 0);
  const project: Project = {
    id: createId(),
    name: input.name.trim(),
    color: input.color,
    isFavorite: input.isFavorite ?? false,
    isInbox: false,
    viewMode: input.viewMode ?? 'list',
    order: maxOrder + 1,
    createdAt: Date.now(),
  };
  await db.projects.add(project);
  return project;
}

export async function updateProject(id: string, changes: Partial<Project>): Promise<void> {
  await db.projects.update(id, changes);
}

export async function deleteProjectCascade(id: string): Promise<void> {
  if (id === INBOX_PROJECT_ID) return;
  await db.transaction('rw', db.projects, db.sections, db.tasks, async () => {
    await db.tasks.where('projectId').equals(id).delete();
    await db.sections.where('projectId').equals(id).delete();
    await db.projects.delete(id);
  });
}

export async function createSection(projectId: string, name: string): Promise<Section> {
  const existing = await db.sections.where('projectId').equals(projectId).toArray();
  const maxOrder = existing.reduce((m, s) => Math.max(m, s.order), -1);
  const section: Section = {
    id: createId(),
    projectId,
    name: name.trim(),
    order: maxOrder + 1,
    collapsed: false,
    createdAt: Date.now(),
  };
  await db.sections.add(section);
  return section;
}

export async function updateSection(id: string, changes: Partial<Section>): Promise<void> {
  await db.sections.update(id, changes);
}

export async function deleteSectionCascade(id: string): Promise<void> {
  await db.transaction('rw', db.sections, db.tasks, async () => {
    await db.tasks.where('sectionId').equals(id).delete();
    await db.sections.delete(id);
  });
}

export async function createLabel(name: string, color: string, isFavorite = false): Promise<Label> {
  const all = await db.labels.toArray();
  const maxOrder = all.reduce((m, l) => Math.max(m, l.order), -1);
  const label: Label = {
    id: createId(),
    name: name.trim().replace(/^@+/, ''),
    color,
    isFavorite,
    order: maxOrder + 1,
  };
  await db.labels.add(label);
  return label;
}

export async function updateLabel(id: string, changes: Partial<Label>): Promise<void> {
  await db.labels.update(id, changes);
}

export async function deleteLabel(id: string): Promise<void> {
  await db.transaction('rw', db.labels, db.tasks, async () => {
    const tasksWithLabel = await db.tasks.where('labelIds').equals(id).toArray();
    for (const t of tasksWithLabel) {
      await db.tasks.update(t.id, {
        labelIds: t.labelIds.filter((lid) => lid !== id),
      });
    }
    await db.labels.delete(id);
  });
}

export async function createSavedFilter(input: {
  name: string;
  query: string;
  color: string;
  isFavorite?: boolean;
}): Promise<SavedFilter> {
  const all = await db.filters.toArray();
  const maxOrder = all.reduce((m, f) => Math.max(m, f.order), -1);
  const filter: SavedFilter = {
    id: createId(),
    name: input.name.trim(),
    query: input.query.trim(),
    color: input.color,
    isFavorite: input.isFavorite ?? false,
    order: maxOrder + 1,
  };
  await db.filters.add(filter);
  return filter;
}

export async function updateSavedFilter(id: string, changes: Partial<SavedFilter>): Promise<void> {
  await db.filters.update(id, changes);
}

export async function deleteSavedFilter(id: string): Promise<void> {
  await db.filters.delete(id);
}

export async function updateSettings(changes: Partial<AppSettings>): Promise<void> {
  const current = await db.settings.get('default');
  const merged: AppSettings = {
    id: 'default',
    theme: 'system',
    notificationsEnabled: false,
    sampleDataDismissed: false,
    ...current,
    ...changes,
  };
  await db.settings.put(merged);
}
