import Dexie, { type Table } from 'dexie';
import {
  INBOX_PROJECT_ID,
  type AppSettings,
  type Habit,
  type HabitCheckIn,
  type KanbanStatus,
  type Label,
  type PomodoroState,
  type Priority,
  type Project,
  type ProjectFolder,
  type RecurrenceRule,
  type SavedFilter,
  type Section,
  type SyncEntityType,
  type SyncMetaState,
  type SyncOutboxEntry,
  type Task,
} from '../types/todo';
import { getTodayISO } from '../utils/dateUtils';
import { getNextOccurrence } from '../utils/recurrence';
import { playTaskCompleteSound, setSoundEnabledCache } from '../utils/soundEffects';

export class TodoDatabase extends Dexie {
  projects!: Table<Project, string>;
  sections!: Table<Section, string>;
  tasks!: Table<Task, string>;
  labels!: Table<Label, string>;
  filters!: Table<SavedFilter, string>;
  folders!: Table<ProjectFolder, string>;
  habits!: Table<Habit, string>;
  habitCheckIns!: Table<HabitCheckIn, string>;
  pomodoro!: Table<PomodoroState, string>;
  settings!: Table<AppSettings, string>;
  syncOutbox!: Table<SyncOutboxEntry, string>;
  syncMeta!: Table<SyncMetaState, string>;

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
    this.version(2)
      .stores({
        projects: 'id, order, isFavorite, isInbox',
        sections: 'id, projectId, order',
        tasks: 'id, projectId, sectionId, parentId, dueDate, isCompleted, order, *labelIds',
        labels: 'id, name, order, isFavorite',
        filters: 'id, order, isFavorite',
        settings: 'id',
        syncOutbox: 'key, entityType, updatedAt',
        syncMeta: 'id',
      })
      .upgrade(async (tx) => {
        const now = Date.now();
        await Promise.all([
          tx
            .table('projects')
            .toCollection()
            .modify((p: Project) => {
              if (p.updatedAt === undefined) {
                p.updatedAt = p.id === INBOX_PROJECT_ID ? 0 : (p.createdAt ?? now);
              }
            }),
          tx
            .table('sections')
            .toCollection()
            .modify((s: Section) => {
              if (s.updatedAt === undefined) s.updatedAt = s.createdAt ?? now;
            }),
          tx
            .table('tasks')
            .toCollection()
            .modify((t: Task) => {
              if (t.updatedAt === undefined) t.updatedAt = t.createdAt ?? now;
            }),
          tx
            .table('labels')
            .toCollection()
            .modify((l: Label) => {
              if (l.updatedAt === undefined) l.updatedAt = now;
            }),
          tx
            .table('filters')
            .toCollection()
            .modify((f: SavedFilter) => {
              if (f.updatedAt === undefined) f.updatedAt = now;
            }),
        ]);
      });
    this.version(3).stores({
      projects: 'id, order, isFavorite, isInbox, folderId',
      sections: 'id, projectId, order',
      tasks: 'id, projectId, sectionId, parentId, dueDate, isCompleted, order, *labelIds',
      labels: 'id, name, order, isFavorite',
      filters: 'id, order, isFavorite',
      folders: 'id, order',
      habits: 'id, order, archived, timeOfDay',
      habitCheckIns: 'id, habitId, date, [habitId+date]',
      settings: 'id',
      syncOutbox: 'key, entityType, updatedAt',
      syncMeta: 'id',
    });
    this.version(4).stores({
      projects: 'id, order, isFavorite, isInbox, folderId',
      sections: 'id, projectId, order',
      tasks: 'id, projectId, sectionId, parentId, dueDate, isCompleted, order, *labelIds',
      labels: 'id, name, order, isFavorite',
      filters: 'id, order, isFavorite',
      folders: 'id, order',
      habits: 'id, order, archived, timeOfDay',
      habitCheckIns: 'id, habitId, date, [habitId+date]',
      pomodoro: 'id',
      settings: 'id',
      syncOutbox: 'key, entityType, updatedAt',
      syncMeta: 'id',
    });
  }
}

export const db = new TodoDatabase();

const mutationListeners = new Set<() => void>();

export function onLocalDataMutated(listener: () => void): () => void {
  mutationListeners.add(listener);
  return () => {
    mutationListeners.delete(listener);
  };
}

export function notifyLocalMutation(): void {
  for (const listener of mutationListeners) {
    listener();
  }
}

async function emitTaskCompletedSound(): Promise<void> {
  try {
    const settings = await db.settings.get('default');
    const enabled = settings?.soundEnabled !== false;
    setSoundEnabledCache(enabled);
    if (enabled) {
      playTaskCompleteSound();
    }
  } catch {
    playTaskCompleteSound();
  }
}

async function recordOutbox(
  entityType: SyncEntityType,
  entityId: string,
  action: 'upsert' | 'delete',
  updatedAt: number,
  projectOwnerId?: string
): Promise<void> {
  await db.syncOutbox.put({
    key: `${entityType}:${entityId}`,
    entityType,
    entityId,
    action,
    updatedAt,
    projectOwnerId,
  });
}

async function getProjectShareInfo(
  projectId: string
): Promise<{ readOnly: boolean; projectOwnerId?: string }> {
  const proj = await db.projects.get(projectId);
  if (!proj) return { readOnly: false };
  if (proj.shareRole === 'viewer') return { readOnly: true, projectOwnerId: proj.ownerId };
  if (proj.shareRole === 'editor' && proj.ownerId) {
    return { readOnly: false, projectOwnerId: proj.ownerId };
  }
  return { readOnly: false };
}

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
  kanbanStatus?: KanbanStatus | null;
  estimatedMinutes?: number | null;
  assignedToUserId?: string | null;
  assignedToUsername?: string | null;
  isSample?: boolean;
}

export async function createTask(input: CreateTaskInput): Promise<Task> {
  const now = Date.now();
  const targetProjectId = input.projectId ?? INBOX_PROJECT_ID;
  const shareInfo = await getProjectShareInfo(targetProjectId);
  if (shareInfo.readOnly) {
    throw new Error('Progetto in sola lettura: non puoi aggiungere attività.');
  }

  const [existing, syncMeta] = await Promise.all([
    db.tasks.where('projectId').equals(targetProjectId).toArray(),
    db.syncMeta.get('state'),
  ]);
  const maxOrder = existing.reduce((max, t) => Math.max(max, t.order), -1);

  const task: Task = {
    id: createId(),
    title: input.title.trim(),
    description: input.description?.trim() ?? '',
    projectId: targetProjectId,
    projectOwnerId: shareInfo.projectOwnerId,
    sectionId: input.sectionId ?? null,
    parentId: input.parentId ?? null,
    priority: input.priority ?? 4,
    dueDate: input.dueDate ?? null,
    dueTime: input.dueTime ?? null,
    recurrence: input.recurrence ?? null,
    labelIds: shareInfo.projectOwnerId ? [] : (input.labelIds ?? []),
    isCompleted: input.kanbanStatus === 'done',
    completedAt: input.kanbanStatus === 'done' ? now : null,
    order: maxOrder + 1,
    kanbanStatus: input.kanbanStatus ?? 'todo',
    estimatedMinutes: input.estimatedMinutes ?? null,
    notifiedAt: null,
    createdAt: now,
    updatedAt: now,
    isSample: input.isSample,
    createdByUserId: syncMeta?.user?.id ?? null,
    createdByUsername: syncMeta?.user?.username ?? null,
    assignedToUserId: input.assignedToUserId ?? null,
    assignedToUsername: input.assignedToUsername ?? null,
  };

  await db.transaction('rw', db.tasks, db.syncOutbox, async () => {
    await db.tasks.add(task);
    if (!task.isSample) {
      await recordOutbox('task', task.id, 'upsert', now, task.projectOwnerId);
    }
  });
  notifyLocalMutation();
  return task;
}

export async function updateTask(id: string, changes: Partial<Task>): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.projects, db.tasks, db.syncOutbox, async () => {
    const current = await db.tasks.get(id);
    if (!current) return;

    const currentShare = await getProjectShareInfo(current.projectId);
    if (currentShare.readOnly) return;

    const nextProjectId = changes.projectId ?? current.projectId;
    const nextShare = await getProjectShareInfo(nextProjectId);
    if (nextShare.readOnly) return;
    // Do not move tasks across different owners
    if ((currentShare.projectOwnerId ?? null) !== (nextShare.projectOwnerId ?? null)) {
      return;
    }

    const patch: Partial<Task> = {
      ...changes,
      projectOwnerId: nextShare.projectOwnerId,
      updatedAt: now,
      isSample: false,
    };
    if (nextShare.projectOwnerId && changes.labelIds) {
      patch.labelIds = [];
    }
    if (changes.dueDate !== undefined || changes.dueTime !== undefined) {
      patch.notifiedAt = null;
    }
    const count = await db.tasks.update(id, patch);
    if (count > 0) {
      await recordOutbox('task', id, 'upsert', now, nextShare.projectOwnerId);
    }
  });
  notifyLocalMutation();
}

export async function deleteTaskWithSubtasks(id: string): Promise<Task[]> {
  const deleted: Task[] = [];
  const now = Date.now();
  await db.transaction('rw', db.projects, db.tasks, db.syncOutbox, async () => {
    const root = await db.tasks.get(id);
    if (!root) return;
    const shareInfo = await getProjectShareInfo(root.projectId);
    if (shareInfo.readOnly) return;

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
      for (const t of deleted) {
        if (!t.isSample) {
          await recordOutbox('task', t.id, 'delete', now, t.projectOwnerId);
        }
      }
    }
  });
  if (deleted.length > 0) {
    notifyLocalMutation();
  }
  return deleted;
}

export async function restoreTasks(tasks: Task[]): Promise<void> {
  if (tasks.length === 0) return;
  const now = Date.now();
  const stamped = tasks.map((t) => ({ ...t, updatedAt: now }));
  await db.transaction('rw', db.tasks, db.syncOutbox, async () => {
    await db.tasks.bulkPut(stamped);
    for (const t of stamped) {
      if (!t.isSample) {
        await recordOutbox('task', t.id, 'upsert', now, t.projectOwnerId);
      }
    }
  });
  notifyLocalMutation();
}

export interface ToggleCompletionResult {
  previousTask: Task;
  nextOccurrenceId?: string;
}

export async function toggleTaskCompletion(id: string): Promise<ToggleCompletionResult | null> {
  const task = await db.tasks.get(id);
  if (!task) return null;

  const shareInfo = await getProjectShareInfo(task.projectId);
  if (shareInfo.readOnly) return null;

  const previousTask: Task = { ...task };
  const now = Date.now();
  const ownerId = task.projectOwnerId ?? shareInfo.projectOwnerId;

  if (!task.isCompleted) {
    let nextOccurrenceId: string | undefined;

    await db.transaction('rw', db.tasks, db.syncOutbox, async () => {
      await db.tasks.update(id, {
        isCompleted: true,
        completedAt: now,
        kanbanStatus: 'done',
        updatedAt: now,
        isSample: false,
      });
      await recordOutbox('task', id, 'upsert', now, ownerId);

      if (task.recurrence) {
        const baseDate = task.dueDate ?? getTodayISO();
        const nextDueDate = getNextOccurrence(baseDate, task.recurrence);
        const nextTask: Task = {
          ...task,
          id: createId(),
          projectOwnerId: ownerId,
          dueDate: nextDueDate,
          isCompleted: false,
          completedAt: null,
          kanbanStatus: 'todo',
          notifiedAt: null,
          createdAt: now + 1,
          updatedAt: now + 1,
          isSample: false,
        };
        await db.tasks.add(nextTask);
        await recordOutbox('task', nextTask.id, 'upsert', now + 1, ownerId);
        nextOccurrenceId = nextTask.id;
      }
    });

    notifyLocalMutation();
    void emitTaskCompletedSound();
    return { previousTask, nextOccurrenceId };
  } else {
    await db.transaction('rw', db.tasks, db.syncOutbox, async () => {
      await db.tasks.update(id, {
        isCompleted: false,
        completedAt: null,
        kanbanStatus: 'todo',
        updatedAt: now,
        isSample: false,
      });
      await recordOutbox('task', id, 'upsert', now, ownerId);
    });
    notifyLocalMutation();
    return { previousTask };
  }
}

export async function duplicateTask(id: string): Promise<Task | null> {
  const source = await db.tasks.get(id);
  if (!source) return null;
  const shareInfo = await getProjectShareInfo(source.projectId);
  if (shareInfo.readOnly) return null;

  const now = Date.now();
  const existing = await db.tasks.where('projectId').equals(source.projectId).toArray();
  const maxOrder = existing.reduce((max, t) => Math.max(max, t.order), -1);

  const copy: Task = {
    ...source,
    id: createId(),
    title: `${source.title} (copia)`,
    projectOwnerId: shareInfo.projectOwnerId,
    isCompleted: false,
    completedAt: null,
    kanbanStatus: source.isCompleted ? 'todo' : (source.kanbanStatus ?? 'todo'),
    notifiedAt: null,
    order: maxOrder + 1,
    createdAt: now,
    updatedAt: now,
    isSample: false,
  };

  await db.transaction('rw', db.tasks, db.syncOutbox, async () => {
    await db.tasks.add(copy);
    await recordOutbox('task', copy.id, 'upsert', now, copy.projectOwnerId);
  });
  notifyLocalMutation();
  return copy;
}

export async function moveTaskKanban(
  id: string,
  targetColumn: KanbanStatus,
  order?: number
): Promise<void> {
  const now = Date.now();
  let justCompleted = false;
  await db.transaction('rw', db.projects, db.tasks, db.syncOutbox, async () => {
    const existing = await db.tasks.get(id);
    if (!existing) return;
    const shareInfo = await getProjectShareInfo(existing.projectId);
    if (shareInfo.readOnly) return;

    const isDone = targetColumn === 'done';
    justCompleted = !existing.isCompleted && isDone;
    const patch: Partial<Task> = {
      kanbanStatus: targetColumn,
      isCompleted: isDone,
      completedAt: isDone ? (existing.completedAt ?? now) : null,
      updatedAt: now,
      isSample: false,
    };
    if (order !== undefined) {
      patch.order = order;
    }

    const count = await db.tasks.update(id, patch);
    if (count > 0) {
      await recordOutbox('task', id, 'upsert', now, existing.projectOwnerId ?? shareInfo.projectOwnerId);
    }
  });
  notifyLocalMutation();
  if (justCompleted) {
    void emitTaskCompletedSound();
  }
}

export async function undoToggleCompletion(result: ToggleCompletionResult): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.tasks, db.syncOutbox, async () => {
    const restored: Task = { ...result.previousTask, updatedAt: now };
    await db.tasks.put(restored);
    if (!restored.isSample) {
      await recordOutbox('task', restored.id, 'upsert', now, restored.projectOwnerId);
    }
    if (result.nextOccurrenceId) {
      await db.tasks.delete(result.nextOccurrenceId);
      await recordOutbox('task', result.nextOccurrenceId, 'delete', now, restored.projectOwnerId);
    }
  });
  notifyLocalMutation();
}

export async function reorderTasks(
  updates: Array<{ id: string; order: number; sectionId?: string | null }>
): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.projects, db.tasks, db.syncOutbox, async () => {
    for (const u of updates) {
      const existing = await db.tasks.get(u.id);
      if (!existing) continue;
      const shareInfo = await getProjectShareInfo(existing.projectId);
      if (shareInfo.readOnly) continue;

      const patch: Partial<Task> = { order: u.order, updatedAt: now, isSample: false };
      if (u.sectionId !== undefined) {
        patch.sectionId = u.sectionId;
      }
      const count = await db.tasks.update(u.id, patch);
      if (count > 0) {
        await recordOutbox('task', u.id, 'upsert', now, existing.projectOwnerId ?? shareInfo.projectOwnerId);
      }
    }
  });
  notifyLocalMutation();
}

export async function rescheduleOverdueToToday(
  taskIds: string[],
  todayISO: string
): Promise<Array<{ id: string; prevDueDate: string | null }>> {
  const snapshots: Array<{ id: string; prevDueDate: string | null }> = [];
  const now = Date.now();
  await db.transaction('rw', db.projects, db.tasks, db.syncOutbox, async () => {
    for (const id of taskIds) {
      const t = await db.tasks.get(id);
      if (!t) continue;
      const shareInfo = await getProjectShareInfo(t.projectId);
      if (shareInfo.readOnly) continue;
      snapshots.push({ id: t.id, prevDueDate: t.dueDate });
      await db.tasks.update(id, {
        dueDate: todayISO,
        notifiedAt: null,
        updatedAt: now,
        isSample: false,
      });
      await recordOutbox('task', id, 'upsert', now, t.projectOwnerId ?? shareInfo.projectOwnerId);
    }
  });
  if (snapshots.length > 0) {
    notifyLocalMutation();
  }
  return snapshots;
}

export async function restoreTaskDueDates(
  snapshots: Array<{ id: string; prevDueDate: string | null }>
): Promise<void> {
  if (snapshots.length === 0) return;
  const now = Date.now();
  await db.transaction('rw', db.tasks, db.syncOutbox, async () => {
    for (const s of snapshots) {
      const existing = await db.tasks.get(s.id);
      if (!existing) continue;
      const count = await db.tasks.update(s.id, {
        dueDate: s.prevDueDate,
        updatedAt: now,
      });
      if (count > 0) {
        await recordOutbox('task', s.id, 'upsert', now, existing.projectOwnerId);
      }
    }
  });
  notifyLocalMutation();
}

export async function createProject(input: {
  name: string;
  color: string;
  emoji?: string | null;
  folderId?: string | null;
  isFavorite?: boolean;
  viewMode?: 'list' | 'board' | 'workflow';
}): Promise<Project> {
  const now = Date.now();
  const all = await db.projects.toArray();
  const maxOrder = all.reduce((m, p) => Math.max(m, p.order), 0);
  const project: Project = {
    id: createId(),
    name: input.name.trim(),
    color: input.color,
    emoji: input.emoji ?? null,
    folderId: input.folderId ?? null,
    isFavorite: input.isFavorite ?? false,
    isInbox: false,
    viewMode: input.viewMode ?? 'list',
    order: maxOrder + 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction('rw', db.projects, db.syncOutbox, async () => {
    await db.projects.add(project);
    await recordOutbox('project', project.id, 'upsert', now);
  });
  notifyLocalMutation();
  return project;
}

export async function updateProject(id: string, changes: Partial<Project>): Promise<void> {
  const now = Date.now();
  let updatedShared = false;
  await db.transaction('rw', db.projects, db.syncOutbox, async () => {
    const existing = await db.projects.get(id);
    if (!existing) return;
    if (existing.shareRole && existing.shareRole !== 'owner') {
      // Shared project metadata is owned by the project owner; viewMode can still be toggled locally if needed
      if (changes.viewMode !== undefined && Object.keys(changes).length === 1) {
        await db.projects.update(id, { viewMode: changes.viewMode });
        updatedShared = true;
      }
      return;
    }
    const count = await db.projects.update(id, { ...changes, updatedAt: now, isSample: false });
    if (count > 0) {
      await recordOutbox('project', id, 'upsert', now);
    }
  });
  if (!updatedShared) {
    notifyLocalMutation();
  }
}

export async function reorderProjects(
  updates: Array<{ id: string; order: number; folderId?: string | null }>
): Promise<void> {
  if (updates.length === 0) return;
  const now = Date.now();
  let changed = false;
  await db.transaction('rw', db.projects, db.syncOutbox, async () => {
    for (const u of updates) {
      if (u.id === INBOX_PROJECT_ID) continue;
      const existing = await db.projects.get(u.id);
      if (!existing || (existing.shareRole && existing.shareRole !== 'owner')) continue;
      const patch: Partial<Project> = { order: u.order, updatedAt: now, isSample: false };
      if (u.folderId !== undefined) {
        patch.folderId = u.folderId;
      }
      const count = await db.projects.update(u.id, patch);
      if (count > 0) {
        changed = true;
        await recordOutbox('project', u.id, 'upsert', now);
      }
    }
  });
  if (changed) notifyLocalMutation();
}

export async function reorderFolders(
  updates: Array<{ id: string; order: number }>
): Promise<void> {
  if (updates.length === 0) return;
  const now = Date.now();
  let changed = false;
  await db.transaction('rw', db.folders, db.syncOutbox, async () => {
    for (const u of updates) {
      const existing = await db.folders.get(u.id);
      if (!existing || (existing.shareRole && existing.shareRole !== 'owner')) continue;
      const count = await db.folders.update(u.id, {
        order: u.order,
        updatedAt: now,
        isSample: false,
      });
      if (count > 0) {
        changed = true;
        await recordOutbox('folder', u.id, 'upsert', now);
      }
    }
  });
  if (changed) notifyLocalMutation();
}

export async function deleteProjectCascade(id: string): Promise<void> {
  if (id === INBOX_PROJECT_ID) return;
  const now = Date.now();
  await db.transaction('rw', db.projects, db.sections, db.tasks, db.syncOutbox, async () => {
    const proj = await db.projects.get(id);
    if (!proj || (proj.shareRole && proj.shareRole !== 'owner')) return;

    const projectTasks = await db.tasks.where('projectId').equals(id).toArray();
    const projectSections = await db.sections.where('projectId').equals(id).toArray();

    await db.tasks.where('projectId').equals(id).delete();
    await db.sections.where('projectId').equals(id).delete();
    await db.projects.delete(id);

    for (const t of projectTasks) {
      if (!t.isSample) await recordOutbox('task', t.id, 'delete', now);
    }
    for (const s of projectSections) {
      if (!s.isSample) await recordOutbox('section', s.id, 'delete', now);
    }
    if (!proj.isSample) {
      await recordOutbox('project', id, 'delete', now);
    }
  });
  notifyLocalMutation();
}

export async function removeSharedProjectLocally(projectId: string): Promise<void> {
  await db.transaction('rw', db.projects, db.sections, db.tasks, db.syncOutbox, async () => {
    const proj = await db.projects.get(projectId);
    if (!proj || !proj.shareRole || proj.shareRole === 'owner') return;

    const secs = await db.sections.where('projectId').equals(projectId).toArray();
    const tks = await db.tasks.where('projectId').equals(projectId).toArray();

    await db.tasks.where('projectId').equals(projectId).delete();
    await db.sections.where('projectId').equals(projectId).delete();
    await db.projects.delete(projectId);

    for (const s of secs) await db.syncOutbox.delete(`section:${s.id}`);
    for (const t of tks) await db.syncOutbox.delete(`task:${t.id}`);
  });
}

export async function createSection(projectId: string, name: string): Promise<Section> {
  const now = Date.now();
  const shareInfo = await getProjectShareInfo(projectId);
  if (shareInfo.readOnly) {
    throw new Error('Progetto in sola lettura: non puoi creare sezioni.');
  }

  const existing = await db.sections.where('projectId').equals(projectId).toArray();
  const maxOrder = existing.reduce((m, s) => Math.max(m, s.order), -1);
  const section: Section = {
    id: createId(),
    projectId,
    projectOwnerId: shareInfo.projectOwnerId,
    name: name.trim(),
    order: maxOrder + 1,
    collapsed: false,
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction('rw', db.sections, db.syncOutbox, async () => {
    await db.sections.add(section);
    await recordOutbox('section', section.id, 'upsert', now, shareInfo.projectOwnerId);
  });
  notifyLocalMutation();
  return section;
}

export async function updateSection(id: string, changes: Partial<Section>): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.projects, db.sections, db.syncOutbox, async () => {
    const sec = await db.sections.get(id);
    if (!sec) return;
    const shareInfo = await getProjectShareInfo(sec.projectId);
    if (shareInfo.readOnly) return;

    const count = await db.sections.update(id, { ...changes, updatedAt: now, isSample: false });
    if (count > 0) {
      await recordOutbox('section', id, 'upsert', now, sec.projectOwnerId ?? shareInfo.projectOwnerId);
    }
  });
  notifyLocalMutation();
}

export async function deleteSectionCascade(id: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.projects, db.sections, db.tasks, db.syncOutbox, async () => {
    const sec = await db.sections.get(id);
    if (!sec) return;
    const shareInfo = await getProjectShareInfo(sec.projectId);
    if (shareInfo.readOnly) return;

    const ownerId = sec.projectOwnerId ?? shareInfo.projectOwnerId;
    const secTasks = await db.tasks.where('sectionId').equals(id).toArray();
    await db.tasks.where('sectionId').equals(id).delete();
    await db.sections.delete(id);

    for (const t of secTasks) {
      if (!t.isSample) await recordOutbox('task', t.id, 'delete', now, t.projectOwnerId ?? ownerId);
    }
    if (!sec.isSample) {
      await recordOutbox('section', id, 'delete', now, ownerId);
    }
  });
  notifyLocalMutation();
}

export async function createLabel(name: string, color: string, isFavorite = false): Promise<Label> {
  const now = Date.now();
  const all = await db.labels.toArray();
  const maxOrder = all.reduce((m, l) => Math.max(m, l.order), -1);
  const label: Label = {
    id: createId(),
    name: name.trim().replace(/^@+/, ''),
    color,
    isFavorite,
    order: maxOrder + 1,
    updatedAt: now,
  };
  await db.transaction('rw', db.labels, db.syncOutbox, async () => {
    await db.labels.add(label);
    await recordOutbox('label', label.id, 'upsert', now);
  });
  notifyLocalMutation();
  return label;
}

export async function updateLabel(id: string, changes: Partial<Label>): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.labels, db.syncOutbox, async () => {
    const count = await db.labels.update(id, { ...changes, updatedAt: now, isSample: false });
    if (count > 0) {
      await recordOutbox('label', id, 'upsert', now);
    }
  });
  notifyLocalMutation();
}

export async function deleteLabel(id: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.labels, db.tasks, db.syncOutbox, async () => {
    const lbl = await db.labels.get(id);
    const tasksWithLabel = await db.tasks.where('labelIds').equals(id).toArray();
    for (const t of tasksWithLabel) {
      await db.tasks.update(t.id, {
        labelIds: t.labelIds.filter((lid) => lid !== id),
        updatedAt: now,
        isSample: false,
      });
      await recordOutbox('task', t.id, 'upsert', now, t.projectOwnerId);
    }
    await db.labels.delete(id);
    if (lbl && !lbl.isSample) {
      await recordOutbox('label', id, 'delete', now);
    }
  });
  notifyLocalMutation();
}

export async function createSavedFilter(input: {
  name: string;
  query: string;
  color: string;
  isFavorite?: boolean;
}): Promise<SavedFilter> {
  const now = Date.now();
  const all = await db.filters.toArray();
  const maxOrder = all.reduce((m, f) => Math.max(m, f.order), -1);
  const filter: SavedFilter = {
    id: createId(),
    name: input.name.trim(),
    query: input.query.trim(),
    color: input.color,
    isFavorite: input.isFavorite ?? false,
    order: maxOrder + 1,
    updatedAt: now,
  };
  await db.transaction('rw', db.filters, db.syncOutbox, async () => {
    await db.filters.add(filter);
    await recordOutbox('filter', filter.id, 'upsert', now);
  });
  notifyLocalMutation();
  return filter;
}

export async function updateSavedFilter(id: string, changes: Partial<SavedFilter>): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.filters, db.syncOutbox, async () => {
    const count = await db.filters.update(id, { ...changes, updatedAt: now, isSample: false });
    if (count > 0) {
      await recordOutbox('filter', id, 'upsert', now);
    }
  });
  notifyLocalMutation();
}

export async function deleteSavedFilter(id: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.filters, db.syncOutbox, async () => {
    const flt = await db.filters.get(id);
    await db.filters.delete(id);
    if (flt && !flt.isSample) {
      await recordOutbox('filter', id, 'delete', now);
    }
  });
  notifyLocalMutation();
}

export async function updateSettings(changes: Partial<AppSettings>): Promise<void> {
  const current = await db.settings.get('default');
  const merged: AppSettings = {
    id: 'default',
    theme: 'system',
    notificationsEnabled: false,
    soundEnabled: true,
    sampleDataDismissed: false,
    ...current,
    ...changes,
  };
  await db.settings.put(merged);
  setSoundEnabledCache(merged.soundEnabled !== false);
}

export async function resetLocalDatabaseForLogout(): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.projects,
      db.sections,
      db.tasks,
      db.labels,
      db.filters,
      db.folders,
      db.habits,
      db.habitCheckIns,
      db.pomodoro,
      db.syncOutbox,
      db.syncMeta,
      db.settings,
    ],
    async () => {
      await Promise.all([
        db.projects.clear(),
        db.sections.clear(),
        db.tasks.clear(),
        db.labels.clear(),
        db.filters.clear(),
        db.folders.clear(),
        db.habits.clear(),
        db.habitCheckIns.clear(),
        db.pomodoro.clear(),
        db.syncOutbox.clear(),
        db.syncMeta.clear(),
      ]);

      await db.projects.put({
        id: INBOX_PROJECT_ID,
        name: 'Inbox',
        color: '#246FE0',
        isFavorite: false,
        isInbox: true,
        viewMode: 'list',
        order: 0,
        createdAt: Date.now(),
        updatedAt: 0,
      });

      const currentSettings = await db.settings.get('default');
      await db.settings.put({
        id: 'default',
        theme: currentSettings?.theme ?? 'system',
        notificationsEnabled: currentSettings?.notificationsEnabled ?? false,
        soundEnabled: currentSettings?.soundEnabled ?? true,
        sampleDataDismissed: true,
      });
    }
  );
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('taskflow_pomodoro_session_v1');
    }
  } catch {
    // Ignore storage errors
  }
}

/* ==================== BULK TASK OPERATIONS ==================== */

export async function bulkUpdateTasks(ids: string[], changes: Partial<Task>): Promise<number> {
  if (ids.length === 0) return 0;
  const now = Date.now();
  let updated = 0;

  await db.transaction('rw', db.projects, db.tasks, db.syncOutbox, async () => {
    for (const id of ids) {
      const current = await db.tasks.get(id);
      if (!current) continue;
      const currentShare = await getProjectShareInfo(current.projectId);
      if (currentShare.readOnly) continue;

      const nextProjectId = changes.projectId ?? current.projectId;
      const nextShare = await getProjectShareInfo(nextProjectId);
      if (nextShare.readOnly) continue;
      if ((currentShare.projectOwnerId ?? null) !== (nextShare.projectOwnerId ?? null)) {
        continue;
      }

      const patch: Partial<Task> = {
        ...changes,
        projectOwnerId: nextShare.projectOwnerId,
        updatedAt: now,
        isSample: false,
      };
      if (changes.projectId !== undefined && changes.projectId !== current.projectId && changes.sectionId === undefined) {
        patch.sectionId = null;
      }
      if (nextShare.projectOwnerId && changes.labelIds) {
        patch.labelIds = [];
      }
      if (changes.dueDate !== undefined || changes.dueTime !== undefined) {
        patch.notifiedAt = null;
      }

      const count = await db.tasks.update(id, patch);
      if (count > 0) {
        updated += 1;
        await recordOutbox('task', id, 'upsert', now, nextShare.projectOwnerId);
      }
    }
  });

  if (updated > 0) notifyLocalMutation();
  return updated;
}

export async function bulkCompleteTasks(ids: string[]): Promise<ToggleCompletionResult[]> {
  if (ids.length === 0) return [];
  const results: ToggleCompletionResult[] = [];
  const now = Date.now();

  await db.transaction('rw', db.projects, db.tasks, db.syncOutbox, async () => {
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const task = await db.tasks.get(id);
      if (!task || task.isCompleted) continue;
      const shareInfo = await getProjectShareInfo(task.projectId);
      if (shareInfo.readOnly) continue;

      const ownerId = task.projectOwnerId ?? shareInfo.projectOwnerId;
      const previousTask: Task = { ...task };
      let nextOccurrenceId: string | undefined;

      await db.tasks.update(id, {
        isCompleted: true,
        completedAt: now,
        kanbanStatus: 'done',
        updatedAt: now,
        isSample: false,
      });
      await recordOutbox('task', id, 'upsert', now, ownerId);

      if (task.recurrence) {
        const baseDate = task.dueDate ?? getTodayISO();
        const nextDueDate = getNextOccurrence(baseDate, task.recurrence);
        const nextTask: Task = {
          ...task,
          id: createId(),
          projectOwnerId: ownerId,
          dueDate: nextDueDate,
          isCompleted: false,
          completedAt: null,
          kanbanStatus: 'todo',
          notifiedAt: null,
          createdAt: now + i + 1,
          updatedAt: now + i + 1,
          isSample: false,
        };
        await db.tasks.add(nextTask);
        await recordOutbox('task', nextTask.id, 'upsert', now + i + 1, ownerId);
        nextOccurrenceId = nextTask.id;
      }

      results.push({ previousTask, nextOccurrenceId });
    }
  });

  if (results.length > 0) {
    notifyLocalMutation();
    void emitTaskCompletedSound();
  }
  return results;
}

export async function bulkDeleteTasks(ids: string[]): Promise<Task[]> {
  if (ids.length === 0) return [];
  const deletedMap = new Map<string, Task>();
  const now = Date.now();

  await db.transaction('rw', db.projects, db.tasks, db.syncOutbox, async () => {
    const collect = async (targetId: string) => {
      if (deletedMap.has(targetId)) return;
      const task = await db.tasks.get(targetId);
      if (!task) return;
      deletedMap.set(task.id, task);
      const children = await db.tasks.where('parentId').equals(targetId).toArray();
      for (const child of children) {
        await collect(child.id);
      }
    };

    for (const id of ids) {
      const root = await db.tasks.get(id);
      if (!root) continue;
      const shareInfo = await getProjectShareInfo(root.projectId);
      if (shareInfo.readOnly) continue;
      await collect(id);
    }

    const deleted = Array.from(deletedMap.values());
    if (deleted.length > 0) {
      await db.tasks.bulkDelete(deleted.map((t) => t.id));
      for (const t of deleted) {
        if (!t.isSample) {
          await recordOutbox('task', t.id, 'delete', now, t.projectOwnerId);
        }
      }
    }
  });

  const deleted = Array.from(deletedMap.values());
  if (deleted.length > 0) notifyLocalMutation();
  return deleted;
}

/* ==================== PROJECT FOLDERS ==================== */

export async function createFolder(input: {
  name: string;
  color: string;
  emoji?: string | null;
}): Promise<ProjectFolder> {
  const now = Date.now();
  const all = await db.folders.toArray();
  const maxOrder = all.reduce((m, f) => Math.max(m, f.order), -1);
  const folder: ProjectFolder = {
    id: createId(),
    name: input.name.trim(),
    color: input.color,
    emoji: input.emoji ?? null,
    collapsed: false,
    order: maxOrder + 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction('rw', db.folders, db.syncOutbox, async () => {
    await db.folders.add(folder);
    await recordOutbox('folder', folder.id, 'upsert', now);
  });
  notifyLocalMutation();
  return folder;
}

export async function updateFolder(id: string, changes: Partial<ProjectFolder>): Promise<void> {
  const now = Date.now();
  let updatedShared = false;
  await db.transaction('rw', db.folders, db.syncOutbox, async () => {
    const existing = await db.folders.get(id);
    if (!existing) return;
    if (existing.shareRole && existing.shareRole !== 'owner') {
      if (changes.collapsed !== undefined && Object.keys(changes).length === 1) {
        await db.folders.update(id, { collapsed: changes.collapsed });
        updatedShared = true;
      }
      return;
    }
    const count = await db.folders.update(id, { ...changes, updatedAt: now, isSample: false });
    if (count > 0) {
      await recordOutbox('folder', id, 'upsert', now);
    }
  });
  if (!updatedShared) {
    notifyLocalMutation();
  }
}

export async function deleteFolder(id: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.folders, db.projects, db.syncOutbox, async () => {
    const folder = await db.folders.get(id);
    if (!folder || (folder.shareRole && folder.shareRole !== 'owner')) return;
    const memberProjects = await db.projects.filter((p) => p.folderId === id).toArray();
    for (const p of memberProjects) {
      if (!p.shareRole || p.shareRole === 'owner') {
        await db.projects.update(p.id, { folderId: null, updatedAt: now });
        await recordOutbox('project', p.id, 'upsert', now);
      }
    }
    await db.folders.delete(id);
    if (!folder.isSample) {
      await recordOutbox('folder', id, 'delete', now);
    }
  });
  notifyLocalMutation();
}

export async function removeSharedFolderLocally(folderId: string): Promise<void> {
  await db.transaction('rw', db.folders, db.projects, db.sections, db.tasks, db.syncOutbox, async () => {
    const folder = await db.folders.get(folderId);
    if (!folder || !folder.shareRole || folder.shareRole === 'owner') return;

    const childProjs = await db.projects
      .filter((p) => p.folderId === folderId && Boolean(p.shareRole && p.shareRole !== 'owner'))
      .toArray();
    for (const p of childProjs) {
      const secs = await db.sections.where('projectId').equals(p.id).toArray();
      const tks = await db.tasks.where('projectId').equals(p.id).toArray();
      await db.tasks.where('projectId').equals(p.id).delete();
      await db.sections.where('projectId').equals(p.id).delete();
      await db.projects.delete(p.id);
      for (const s of secs) await db.syncOutbox.delete(`section:${s.id}`);
      for (const t of tks) await db.syncOutbox.delete(`task:${t.id}`);
    }
    await db.folders.delete(folderId);
  });
}

export async function bulkUpdateProjects(ids: string[], changes: Partial<Project>): Promise<number> {
  if (ids.length === 0) return 0;
  const now = Date.now();
  let updated = 0;

  await db.transaction('rw', db.projects, db.syncOutbox, async () => {
    for (const id of ids) {
      if (id === INBOX_PROJECT_ID) continue;
      const existing = await db.projects.get(id);
      if (!existing || (existing.shareRole && existing.shareRole !== 'owner')) continue;
      const count = await db.projects.update(id, { ...changes, updatedAt: now, isSample: false });
      if (count > 0) {
        updated += 1;
        await recordOutbox('project', id, 'upsert', now);
      }
    }
  });

  if (updated > 0) notifyLocalMutation();
  return updated;
}

export async function bulkDeleteProjectsCascade(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const now = Date.now();
  let deletedCount = 0;

  await db.transaction('rw', db.projects, db.sections, db.tasks, db.syncOutbox, async () => {
    for (const id of ids) {
      if (id === INBOX_PROJECT_ID) continue;
      const proj = await db.projects.get(id);
      if (!proj || (proj.shareRole && proj.shareRole !== 'owner')) continue;

      const projectTasks = await db.tasks.where('projectId').equals(id).toArray();
      const projectSections = await db.sections.where('projectId').equals(id).toArray();

      await db.tasks.where('projectId').equals(id).delete();
      await db.sections.where('projectId').equals(id).delete();
      await db.projects.delete(id);
      deletedCount += 1;

      for (const t of projectTasks) {
        if (!t.isSample) await recordOutbox('task', t.id, 'delete', now);
      }
      for (const s of projectSections) {
        if (!s.isSample) await recordOutbox('section', s.id, 'delete', now);
      }
      if (!proj.isSample) {
        await recordOutbox('project', id, 'delete', now);
      }
    }
  });

  if (deletedCount > 0) notifyLocalMutation();
  return deletedCount;
}

/* ==================== HABIT TRACKER ==================== */

export type CreateHabitInput = Omit<Habit, 'id' | 'order' | 'archived' | 'createdAt' | 'updatedAt'>;

export async function createHabit(input: CreateHabitInput): Promise<Habit> {
  const now = Date.now();
  const all = await db.habits.toArray();
  const maxOrder = all.reduce((m, h) => Math.max(m, h.order), -1);
  const habit: Habit = {
    ...input,
    id: createId(),
    name: input.name.trim(),
    description: input.description.trim(),
    unit: input.unit.trim(),
    targetValue: input.goalType === 'binary' ? 1 : Math.max(1, input.targetValue),
    stepValue: input.goalType === 'binary' ? 1 : Math.max(1, input.stepValue),
    archived: false,
    order: maxOrder + 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction('rw', db.habits, db.syncOutbox, async () => {
    await db.habits.add(habit);
    await recordOutbox('habit', habit.id, 'upsert', now);
  });
  notifyLocalMutation();
  return habit;
}

export async function updateHabit(id: string, changes: Partial<Habit>): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.habits, db.syncOutbox, async () => {
    const count = await db.habits.update(id, { ...changes, updatedAt: now });
    if (count > 0) {
      await recordOutbox('habit', id, 'upsert', now);
    }
  });
  notifyLocalMutation();
}

export async function deleteHabitCascade(id: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.habits, db.habitCheckIns, db.syncOutbox, async () => {
    const checkIns = await db.habitCheckIns.where('habitId').equals(id).toArray();
    await db.habitCheckIns.where('habitId').equals(id).delete();
    await db.habits.delete(id);
    for (const c of checkIns) {
      await recordOutbox('habit_checkin', c.id, 'delete', now);
    }
    await recordOutbox('habit', id, 'delete', now);
  });
  notifyLocalMutation();
}

export async function upsertHabitCheckIn(
  habit: Habit,
  date: string,
  patch: { value?: number; completed?: boolean; note?: string; focusMinutesDelta?: number }
): Promise<HabitCheckIn> {
  const now = Date.now();
  const id = `${habit.id}:${date}`;
  let result!: HabitCheckIn;

  await db.transaction('rw', db.habitCheckIns, db.syncOutbox, async () => {
    const existing = await db.habitCheckIns.get(id);
    const nextValue = patch.value !== undefined ? Math.max(0, patch.value) : (existing?.value ?? 0);
    const nextCompleted =
      patch.completed !== undefined
        ? patch.completed
        : habit.goalType === 'binary'
          ? nextValue >= 1
          : nextValue >= habit.targetValue;
    const nextNote = patch.note !== undefined ? patch.note : (existing?.note ?? '');
    const nextFocus = Math.max(0, (existing?.focusMinutes ?? 0) + (patch.focusMinutesDelta ?? 0));

    result = {
      id,
      habitId: habit.id,
      date,
      value: nextValue,
      completed: nextCompleted,
      note: nextNote,
      focusMinutes: nextFocus,
      updatedAt: now,
    };
    await db.habitCheckIns.put(result);
    await recordOutbox('habit_checkin', result.id, 'upsert', now);
  });

  notifyLocalMutation();
  return result;
}

export async function stepHabitCheckIn(
  habit: Habit,
  date: string
): Promise<{ checkIn: HabitCheckIn; justCompleted: boolean }> {
  const existing = await db.habitCheckIns.get(`${habit.id}:${date}`);
  const wasCompleted = Boolean(existing?.completed);

  let nextValue: number;
  let nextCompleted: boolean;

  if (habit.goalType === 'binary') {
    nextCompleted = !wasCompleted;
    nextValue = nextCompleted ? 1 : 0;
  } else {
    const curVal = existing?.value ?? 0;
    const step = Math.max(1, habit.stepValue || 1);
    nextValue = curVal + step;
    nextCompleted = nextValue >= Math.max(1, habit.targetValue);
  }

  const checkIn = await upsertHabitCheckIn(habit, date, {
    value: nextValue,
    completed: nextCompleted,
  });

  return { checkIn, justCompleted: !wasCompleted && checkIn.completed };
}

export async function logHabitPomodoroSession(
  habitId: string,
  date: string,
  minutes: number
): Promise<{ habit: Habit; checkIn: HabitCheckIn; justCompleted: boolean } | null> {
  const habit = await db.habits.get(habitId);
  if (!habit) return null;

  const existing = await db.habitCheckIns.get(`${habit.id}:${date}`);
  const wasCompleted = Boolean(existing?.completed);
  const unitLower = habit.unit.trim().toLowerCase();
  const isMinuteUnit =
    habit.goalType === 'quantitative' &&
    (unitLower === 'min' || unitLower === 'minuti' || unitLower === 'm' || unitLower === 'minutes');

  let nextValue: number;
  let nextCompleted: boolean;
  if (habit.goalType === 'binary') {
    nextValue = 1;
    nextCompleted = true;
  } else if (isMinuteUnit) {
    nextValue = (existing?.value ?? 0) + Math.max(1, minutes);
    nextCompleted = nextValue >= Math.max(1, habit.targetValue);
  } else {
    nextValue = Math.max(existing?.value ?? 0, habit.targetValue);
    nextCompleted = true;
  }

  const checkIn = await upsertHabitCheckIn(habit, date, {
    value: nextValue,
    completed: nextCompleted,
    focusMinutesDelta: Math.max(1, minutes),
  });

  return { habit, checkIn, justCompleted: !wasCompleted && checkIn.completed };
}

export async function savePomodoroState(state: PomodoroState): Promise<void> {
  await db.transaction('rw', db.pomodoro, db.syncOutbox, async () => {
    await db.pomodoro.put(state);
    await recordOutbox('pomodoro', state.id, 'upsert', state.updatedAt);
  });
  notifyLocalMutation();
}
