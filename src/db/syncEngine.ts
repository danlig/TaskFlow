import { ApiError, api, type SyncPullResponse, type SyncPushItemPayload } from '../api/client';
import {
  INBOX_PROJECT_ID,
  type Habit,
  type HabitCheckIn,
  type KanbanStatus,
  type Label,
  type PomodoroPhase,
  type PomodoroState,
  type Priority,
  type Project,
  type ProjectFolder,
  type RecurrenceRule,
  type SavedFilter,
  type Section,
  type Task,
} from '../types/todo';
import { db } from './database';
import { clearSampleData, ensureInboxAndSettings } from './seed';

const PUSH_BATCH_SIZE = 200;

let inFlightSync: Promise<number> | null = null;

function serializeProject(p: Project, fallbackNow: number): SyncPushItemPayload {
  const updatedAt = p.updatedAt ?? p.createdAt ?? fallbackNow;
  return {
    entityType: 'project',
    id: p.id,
    updatedAt,
    data: {
      name: p.name,
      color: p.color,
      emoji: p.emoji ?? null,
      folderId: p.folderId ?? null,
      isFavorite: p.isFavorite,
      isInbox: p.id === INBOX_PROJECT_ID ? true : p.isInbox,
      viewMode: p.viewMode,
      order: p.order,
      createdAt: p.createdAt,
    },
  };
}

function serializeSection(s: Section, fallbackNow: number): SyncPushItemPayload {
  const updatedAt = s.updatedAt ?? s.createdAt ?? fallbackNow;
  return {
    entityType: 'section',
    id: s.id,
    updatedAt,
    projectOwnerId: s.projectOwnerId,
    data: {
      projectId: s.projectId,
      name: s.name,
      order: s.order,
      collapsed: s.collapsed,
      createdAt: s.createdAt,
    },
  };
}

function serializeTask(t: Task, fallbackNow: number): SyncPushItemPayload {
  const updatedAt = t.updatedAt ?? t.createdAt ?? fallbackNow;
  return {
    entityType: 'task',
    id: t.id,
    updatedAt,
    projectOwnerId: t.projectOwnerId,
    data: {
      title: t.title,
      description: t.description,
      projectId: t.projectId,
      sectionId: t.sectionId,
      parentId: t.parentId,
      priority: t.priority,
      dueDate: t.dueDate,
      dueTime: t.dueTime,
      recurrence: t.recurrence,
      labelIds: t.projectOwnerId ? [] : t.labelIds,
      isCompleted: t.isCompleted,
      completedAt: t.completedAt,
      order: t.order,
      kanbanStatus: t.kanbanStatus ?? null,
      estimatedMinutes: t.estimatedMinutes ?? null,
      createdByUserId: t.createdByUserId ?? null,
      createdByUsername: t.createdByUsername ?? null,
      assignedToUserId: t.assignedToUserId ?? null,
      assignedToUsername: t.assignedToUsername ?? null,
      createdAt: t.createdAt,
    },
  };
}

function serializeLabel(l: Label, fallbackNow: number): SyncPushItemPayload {
  const updatedAt = l.updatedAt ?? fallbackNow;
  return {
    entityType: 'label',
    id: l.id,
    updatedAt,
    data: {
      name: l.name,
      color: l.color,
      isFavorite: l.isFavorite,
      order: l.order,
    },
  };
}

function serializeFilter(f: SavedFilter, fallbackNow: number): SyncPushItemPayload {
  const updatedAt = f.updatedAt ?? fallbackNow;
  return {
    entityType: 'filter',
    id: f.id,
    updatedAt,
    data: {
      name: f.name,
      query: f.query,
      color: f.color,
      isFavorite: f.isFavorite,
      order: f.order,
    },
  };
}

function serializeFolder(f: ProjectFolder, fallbackNow: number): SyncPushItemPayload {
  const updatedAt = f.updatedAt ?? f.createdAt ?? fallbackNow;
  return {
    entityType: 'folder',
    id: f.id,
    updatedAt,
    data: {
      name: f.name,
      color: f.color,
      emoji: f.emoji ?? null,
      collapsed: f.collapsed,
      order: f.order,
      createdAt: f.createdAt,
    },
  };
}

function serializeHabit(h: Habit, fallbackNow: number): SyncPushItemPayload {
  const updatedAt = h.updatedAt ?? h.createdAt ?? fallbackNow;
  return {
    entityType: 'habit',
    id: h.id,
    updatedAt,
    data: {
      name: h.name,
      description: h.description,
      icon: h.icon,
      color: h.color,
      frequency: h.frequency,
      goalType: h.goalType,
      targetValue: h.targetValue,
      stepValue: h.stepValue,
      unit: h.unit,
      autoLog: h.autoLog,
      reminders: h.reminders,
      timeOfDay: h.timeOfDay,
      pomodoroMinutes: h.pomodoroMinutes ?? null,
      archived: h.archived,
      order: h.order,
      createdAt: h.createdAt,
    },
  };
}

function serializeHabitCheckIn(c: HabitCheckIn, fallbackNow: number): SyncPushItemPayload {
  const updatedAt = c.updatedAt ?? fallbackNow;
  return {
    entityType: 'habit_checkin',
    id: c.id,
    updatedAt,
    data: {
      habitId: c.habitId,
      date: c.date,
      value: c.value,
      completed: c.completed,
      note: c.note,
      focusMinutes: c.focusMinutes,
    },
  };
}

function serializePomodoro(p: PomodoroState, fallbackNow: number): SyncPushItemPayload {
  const updatedAt = p.updatedAt ?? fallbackNow;
  return {
    entityType: 'pomodoro',
    id: p.id,
    updatedAt,
    data: {
      phase: p.phase,
      secondsLeft: p.secondsLeft,
      endTimeMs: p.endTimeMs,
      isRunning: p.isRunning,
      taskId: p.taskId,
      habitId: p.habitId,
      completedPomodoros: p.completedPomodoros,
      sessionMinutes: p.sessionMinutes,
      durations: p.durations,
      controllerClientId: p.controllerClientId ?? null,
    },
  };
}

async function collectAllRealLocalItems(includeDefaultInbox: boolean): Promise<SyncPushItemPayload[]> {
  const now = Date.now();
  const [projects, sections, tasks, labels, filters, folders, habits, habitCheckIns, pomodoro] =
    await Promise.all([
      db.projects.toArray(),
      db.sections.toArray(),
      db.tasks.toArray(),
      db.labels.toArray(),
      db.filters.toArray(),
      db.folders.toArray(),
      db.habits.toArray(),
      db.habitCheckIns.toArray(),
      db.pomodoro.get('default'),
    ]);

  const items: SyncPushItemPayload[] = [];
  for (const p of projects) {
    if (p.isSample) continue;
    if (p.shareRole && p.shareRole !== 'owner') continue;
    if (p.id === INBOX_PROJECT_ID && !includeDefaultInbox && (p.updatedAt ?? 0) === 0) {
      continue;
    }
    items.push(serializeProject(p, now));
  }
  for (const s of sections) {
    if (!s.isSample && !s.projectOwnerId) items.push(serializeSection(s, now));
  }
  for (const t of tasks) {
    if (!t.isSample && !t.projectOwnerId) items.push(serializeTask(t, now));
  }
  for (const l of labels) {
    if (!l.isSample) items.push(serializeLabel(l, now));
  }
  for (const f of filters) {
    if (!f.isSample) items.push(serializeFilter(f, now));
  }
  for (const folder of folders) {
    if (folder.isSample) continue;
    if (folder.shareRole && folder.shareRole !== 'owner') continue;
    items.push(serializeFolder(folder, now));
  }
  for (const h of habits) {
    items.push(serializeHabit(h, now));
  }
  for (const c of habitCheckIns) {
    items.push(serializeHabitCheckIn(c, now));
  }
  if (pomodoro && pomodoro.updatedAt > 0) {
    items.push(serializePomodoro(pomodoro, now));
  }
  return items;
}

async function pushInChunks(items: SyncPushItemPayload[]): Promise<void> {
  for (let i = 0; i < items.length; i += PUSH_BATCH_SIZE) {
    const chunk = items.slice(i, i + PUSH_BATCH_SIZE);
    await api.pushSync(chunk);
  }
}

async function applyPullToLocalDb(pull: SyncPullResponse): Promise<void> {
  const outboxEntries = await db.syncOutbox.toArray();
  const pendingByKey = new Map(outboxEntries.map((e) => [e.key, e]));
  const sharedCounts = pull.sharedCounts ?? {};
  const sharedFolderCounts = pull.sharedFolderCounts ?? {};
  const projectMembers = pull.projectMembers ?? {};

  await db.transaction(
    'rw',
    [db.projects, db.sections, db.tasks, db.labels, db.filters, db.folders, db.habits, db.habitCheckIns, db.pomodoro],
    async () => {
      if (pull.full) {
        const [localProjs, localSecs, localTasks, localLabels, localFilters, localFolders, localHabits, localCheckIns] =
          await Promise.all([
            db.projects.toArray(),
            db.sections.toArray(),
            db.tasks.toArray(),
            db.labels.toArray(),
            db.filters.toArray(),
            db.folders.toArray(),
            db.habits.toArray(),
            db.habitCheckIns.toArray(),
          ]);

        const remoteProjIds = new Set(pull.projects.map((p) => p.id));
        const remoteSecIds = new Set(pull.sections.map((s) => s.id));
        const remoteTaskIds = new Set(pull.tasks.map((t) => t.id));
        const remoteLabelIds = new Set(pull.labels.map((l) => l.id));
        const remoteFilterIds = new Set(pull.filters.map((f) => f.id));
        const remoteFolderIds = new Set((pull.folders ?? []).map((f) => f.id));
        const remoteHabitIds = new Set((pull.habits ?? []).map((h) => h.id));
        const remoteCheckInIds = new Set((pull.habitCheckIns ?? []).map((c) => c.id));

        const delProjs = localProjs
          .filter(
            (p) =>
              (!p.shareRole || p.shareRole === 'owner') &&
              p.id !== INBOX_PROJECT_ID &&
              !remoteProjIds.has(p.id) &&
              !pendingByKey.has(`project:${p.id}`)
          )
          .map((p) => p.id);
        const delSecs = localSecs
          .filter((s) => !s.projectOwnerId && !remoteSecIds.has(s.id) && !pendingByKey.has(`section:${s.id}`))
          .map((s) => s.id);
        const delTasks = localTasks
          .filter((t) => !t.projectOwnerId && !remoteTaskIds.has(t.id) && !pendingByKey.has(`task:${t.id}`))
          .map((t) => t.id);
        const delLabels = localLabels
          .filter((l) => !remoteLabelIds.has(l.id) && !pendingByKey.has(`label:${l.id}`))
          .map((l) => l.id);
        const delFilters = localFilters
          .filter((f) => !remoteFilterIds.has(f.id) && !pendingByKey.has(`filter:${f.id}`))
          .map((f) => f.id);
        const delFolders = localFolders
          .filter(
            (f) =>
              (!f.shareRole || f.shareRole === 'owner') &&
              !remoteFolderIds.has(f.id) &&
              !pendingByKey.has(`folder:${f.id}`)
          )
          .map((f) => f.id);
        const delHabits = localHabits
          .filter((h) => !remoteHabitIds.has(h.id) && !pendingByKey.has(`habit:${h.id}`))
          .map((h) => h.id);
        const delCheckIns = localCheckIns
          .filter((c) => !remoteCheckInIds.has(c.id) && !pendingByKey.has(`habit_checkin:${c.id}`))
          .map((c) => c.id);

        await Promise.all([
          delProjs.length > 0 ? db.projects.bulkDelete(delProjs) : Promise.resolve(),
          delSecs.length > 0 ? db.sections.bulkDelete(delSecs) : Promise.resolve(),
          delTasks.length > 0 ? db.tasks.bulkDelete(delTasks) : Promise.resolve(),
          delLabels.length > 0 ? db.labels.bulkDelete(delLabels) : Promise.resolve(),
          delFilters.length > 0 ? db.filters.bulkDelete(delFilters) : Promise.resolve(),
          delFolders.length > 0 ? db.folders.bulkDelete(delFolders) : Promise.resolve(),
          delHabits.length > 0 ? db.habits.bulkDelete(delHabits) : Promise.resolve(),
          delCheckIns.length > 0 ? db.habitCheckIns.bulkDelete(delCheckIns) : Promise.resolve(),
        ]);
      }

      // Personal projects
      for (const p of pull.projects) {
        const pending = pendingByKey.get(`project:${p.id}`);
        if (pending && pending.updatedAt > p.updatedAt) continue;
        if (p.deletedAt !== null && p.id !== INBOX_PROJECT_ID) {
          await db.projects.delete(p.id);
        } else if (p.deletedAt === null) {
          await db.projects.put({
            id: p.id,
            name: p.name,
            color: p.color,
            emoji: p.emoji ?? null,
            folderId: p.folderId ?? null,
            isFavorite: p.isFavorite,
            isInbox: p.id === INBOX_PROJECT_ID ? true : p.isInbox,
            viewMode: p.viewMode,
            order: p.order,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
            isSample: false,
            shareRole: 'owner',
            sharedCount: sharedCounts[p.id] ?? 0,
            members: projectMembers[p.id] ?? [],
          });
        }
      }

      // Refresh sharedCount and members on all owned local projects even on empty delta
      const currentOwnedProjects = await db.projects
        .filter((p) => !p.shareRole || p.shareRole === 'owner')
        .toArray();
      for (const op of currentOwnedProjects) {
        const nextCount = sharedCounts[op.id] ?? 0;
        const nextMembers = projectMembers[op.id] ?? [];
        if (
          (op.sharedCount ?? 0) !== nextCount ||
          op.shareRole !== 'owner' ||
          JSON.stringify(op.members ?? []) !== JSON.stringify(nextMembers)
        ) {
          await db.projects.update(op.id, {
            shareRole: 'owner',
            sharedCount: nextCount,
            members: nextMembers,
          });
        }
      }

      for (const s of pull.sections) {
        const pending = pendingByKey.get(`section:${s.id}`);
        if (pending && pending.updatedAt > s.updatedAt) continue;
        if (s.deletedAt !== null) {
          await db.sections.delete(s.id);
        } else {
          await db.sections.put({
            id: s.id,
            projectId: s.projectId,
            name: s.name,
            order: s.order,
            collapsed: s.collapsed,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
            isSample: false,
          });
        }
      }

      for (const t of pull.tasks) {
        const pending = pendingByKey.get(`task:${t.id}`);
        if (pending && pending.updatedAt > t.updatedAt) continue;
        if (t.deletedAt !== null) {
          await db.tasks.delete(t.id);
        } else {
          const existing = await db.tasks.get(t.id);
          await db.tasks.put({
            id: t.id,
            title: t.title,
            description: t.description,
            projectId: t.projectId,
            sectionId: t.sectionId,
            parentId: t.parentId,
            priority: t.priority,
            dueDate: t.dueDate,
            dueTime: t.dueTime,
            recurrence: t.recurrence,
            labelIds: t.labelIds,
            isCompleted: t.isCompleted,
            completedAt: t.completedAt,
            order: t.order,
            kanbanStatus: t.kanbanStatus ?? null,
            estimatedMinutes: t.estimatedMinutes ?? null,
            notifiedAt: existing?.notifiedAt ?? null,
            createdByUserId: t.createdByUserId ?? null,
            createdByUsername: t.createdByUsername ?? null,
            assignedToUserId: t.assignedToUserId ?? null,
            assignedToUsername: t.assignedToUsername ?? null,
            createdAt: t.createdAt,
            updatedAt: t.updatedAt,
            isSample: false,
          });
        }
      }

      for (const l of pull.labels) {
        const pending = pendingByKey.get(`label:${l.id}`);
        if (pending && pending.updatedAt > l.updatedAt) continue;
        if (l.deletedAt !== null) {
          await db.labels.delete(l.id);
        } else {
          await db.labels.put({
            id: l.id,
            name: l.name,
            color: l.color,
            isFavorite: l.isFavorite,
            order: l.order,
            updatedAt: l.updatedAt,
            isSample: false,
          });
        }
      }

      for (const f of pull.filters) {
        const pending = pendingByKey.get(`filter:${f.id}`);
        if (pending && pending.updatedAt > f.updatedAt) continue;
        if (f.deletedAt !== null) {
          await db.filters.delete(f.id);
        } else {
          await db.filters.put({
            id: f.id,
            name: f.name,
            query: f.query,
            color: f.color,
            isFavorite: f.isFavorite,
            order: f.order,
            updatedAt: f.updatedAt,
            isSample: false,
          });
        }
      }

      for (const folder of pull.folders ?? []) {
        const pending = pendingByKey.get(`folder:${folder.id}`);
        if (pending && pending.updatedAt > folder.updatedAt) continue;
        if (folder.deletedAt !== null) {
          await db.folders.delete(folder.id);
        } else {
          await db.folders.put({
            id: folder.id,
            name: folder.name,
            color: folder.color,
            emoji: folder.emoji ?? null,
            collapsed: folder.collapsed,
            order: folder.order,
            createdAt: folder.createdAt,
            updatedAt: folder.updatedAt,
            isSample: false,
            shareRole: 'owner',
            sharedCount: sharedFolderCounts[folder.id] ?? 0,
          });
        }
      }

      const currentOwnedFolders = await db.folders
        .filter((f) => !f.shareRole || f.shareRole === 'owner')
        .toArray();
      for (const ofld of currentOwnedFolders) {
        const nextCount = sharedFolderCounts[ofld.id] ?? 0;
        if ((ofld.sharedCount ?? 0) !== nextCount || ofld.shareRole !== 'owner') {
          await db.folders.update(ofld.id, { shareRole: 'owner', sharedCount: nextCount });
        }
      }

      for (const h of pull.habits ?? []) {
        const pending = pendingByKey.get(`habit:${h.id}`);
        if (pending && pending.updatedAt > h.updatedAt) continue;
        if (h.deletedAt !== null) {
          await db.habits.delete(h.id);
        } else {
          await db.habits.put({
            id: h.id,
            name: h.name,
            description: h.description,
            icon: h.icon,
            color: h.color,
            frequency: h.frequency,
            goalType: h.goalType,
            targetValue: h.targetValue,
            stepValue: h.stepValue,
            unit: h.unit,
            autoLog: h.autoLog,
            reminders: h.reminders,
            timeOfDay: h.timeOfDay,
            pomodoroMinutes: h.pomodoroMinutes ?? null,
            archived: h.archived,
            order: h.order,
            createdAt: h.createdAt,
            updatedAt: h.updatedAt,
          });
        }
      }

      for (const c of pull.habitCheckIns ?? []) {
        const pending = pendingByKey.get(`habit_checkin:${c.id}`);
        if (pending && pending.updatedAt > c.updatedAt) continue;
        if (c.deletedAt !== null) {
          await db.habitCheckIns.delete(c.id);
        } else {
          await db.habitCheckIns.put({
            id: c.id,
            habitId: c.habitId,
            date: c.date,
            value: c.value,
            completed: c.completed,
            note: c.note,
            focusMinutes: c.focusMinutes,
            updatedAt: c.updatedAt,
          });
        }
      }

      if (pull.pomodoro) {
        const pendingPomodoro = pendingByKey.get('pomodoro:default');
        const existingPomodoro = await db.pomodoro.get('default');
        if (
          (!pendingPomodoro || pendingPomodoro.updatedAt <= pull.pomodoro.updatedAt) &&
          (!existingPomodoro || existingPomodoro.updatedAt <= pull.pomodoro.updatedAt)
        ) {
          await db.pomodoro.put(pull.pomodoro);
        }
      } else if (pull.full && !pendingByKey.has('pomodoro:default')) {
        await db.pomodoro.delete('default');
      }

      // Sync shared projects & folders snapshot from other owners
      if (pull.shared) {
        const remoteSharedFolders = pull.shared.folders ?? [];
        const remoteSharedProjs = pull.shared.projects;
        const remoteSharedSecs = pull.shared.sections;
        const remoteSharedTasks = pull.shared.tasks;

        const remoteSharedFolderIds = new Set(remoteSharedFolders.map((f) => f.id));
        const remoteSharedProjIds = new Set(remoteSharedProjs.map((p) => p.id));
        const remoteSharedSecIds = new Set(remoteSharedSecs.map((s) => s.id));
        const remoteSharedTaskIds = new Set(remoteSharedTasks.map((t) => t.id));

        const [localSharedFolders, localSharedProjs, localSharedSecs, localSharedTasks] =
          await Promise.all([
            db.folders.filter((f) => Boolean(f.shareRole && f.shareRole !== 'owner')).toArray(),
            db.projects.filter((p) => Boolean(p.shareRole && p.shareRole !== 'owner')).toArray(),
            db.sections.filter((s) => Boolean(s.projectOwnerId)).toArray(),
            db.tasks.filter((t) => Boolean(t.projectOwnerId)).toArray(),
          ]);

        const staleFolders = localSharedFolders
          .filter((f) => !remoteSharedFolderIds.has(f.id))
          .map((f) => f.id);
        const staleProjs = localSharedProjs.filter((p) => !remoteSharedProjIds.has(p.id)).map((p) => p.id);
        const staleSecs = localSharedSecs
          .filter((s) => !remoteSharedSecIds.has(s.id) && !pendingByKey.has(`section:${s.id}`))
          .map((s) => s.id);
        const staleTasks = localSharedTasks
          .filter((t) => !remoteSharedTaskIds.has(t.id) && !pendingByKey.has(`task:${t.id}`))
          .map((t) => t.id);

        await Promise.all([
          staleFolders.length > 0 ? db.folders.bulkDelete(staleFolders) : Promise.resolve(),
          staleProjs.length > 0 ? db.projects.bulkDelete(staleProjs) : Promise.resolve(),
          staleSecs.length > 0 ? db.sections.bulkDelete(staleSecs) : Promise.resolve(),
          staleTasks.length > 0 ? db.tasks.bulkDelete(staleTasks) : Promise.resolve(),
        ]);

        for (const sf of remoteSharedFolders) {
          const existing = await db.folders.get(sf.id);
          await db.folders.put({
            id: sf.id,
            name: sf.name,
            color: sf.color,
            emoji: sf.emoji ?? null,
            collapsed: existing?.collapsed ?? sf.collapsed,
            order: sf.order,
            createdAt: sf.createdAt,
            updatedAt: sf.updatedAt,
            isSample: false,
            ownerId: sf.ownerId,
            ownerUsername: sf.ownerUsername,
            shareRole: sf.shareRole,
          });
        }

        for (const sp of remoteSharedProjs) {
          const existing = await db.projects.get(sp.id);
          await db.projects.put({
            id: sp.id,
            name: sp.name,
            color: sp.color,
            emoji: sp.emoji ?? null,
            folderId: sp.folderId ?? null,
            isFavorite: sp.isFavorite,
            isInbox: false,
            viewMode: existing?.viewMode ?? sp.viewMode,
            order: sp.order,
            createdAt: sp.createdAt,
            updatedAt: sp.updatedAt,
            isSample: false,
            ownerId: sp.ownerId,
            ownerUsername: sp.ownerUsername,
            shareRole: sp.shareRole,
            members: projectMembers[sp.id] ?? [],
          });
        }

        for (const ss of remoteSharedSecs) {
          const pending = pendingByKey.get(`section:${ss.id}`);
          if (pending && pending.updatedAt > ss.updatedAt) continue;
          await db.sections.put({
            id: ss.id,
            projectId: ss.projectId,
            projectOwnerId: ss.projectOwnerId,
            name: ss.name,
            order: ss.order,
            collapsed: ss.collapsed,
            createdAt: ss.createdAt,
            updatedAt: ss.updatedAt,
            isSample: false,
          });
        }

        for (const st of remoteSharedTasks) {
          const pending = pendingByKey.get(`task:${st.id}`);
          if (pending && pending.updatedAt > st.updatedAt) continue;
          const existing = await db.tasks.get(st.id);
          await db.tasks.put({
            id: st.id,
            title: st.title,
            description: st.description,
            projectId: st.projectId,
            projectOwnerId: st.projectOwnerId,
            sectionId: st.sectionId,
            parentId: st.parentId,
            priority: st.priority,
            dueDate: st.dueDate,
            dueTime: st.dueTime,
            recurrence: st.recurrence,
            labelIds: [],
            isCompleted: st.isCompleted,
            completedAt: st.completedAt,
            order: st.order,
            kanbanStatus: st.kanbanStatus ?? null,
            estimatedMinutes: st.estimatedMinutes ?? null,
            notifiedAt: existing?.notifiedAt ?? null,
            createdByUserId: st.createdByUserId ?? null,
            createdByUsername: st.createdByUsername ?? null,
            assignedToUserId: st.assignedToUserId ?? null,
            assignedToUsername: st.assignedToUsername ?? null,
            createdAt: st.createdAt,
            updatedAt: st.updatedAt,
            isSample: false,
          });
        }
      }
    }
  );

  await ensureInboxAndSettings();
}

async function runExclusiveSync(task: () => Promise<number>): Promise<number> {
  if (inFlightSync) {
    return inFlightSync;
  }
  const promise = task().finally(() => {
    if (inFlightSync === promise) {
      inFlightSync = null;
    }
  });
  inFlightSync = promise;
  return promise;
}

async function doInitialLoginSync(userId: string): Promise<number> {
  await clearSampleData();

  const outboxSnapshot = await db.syncOutbox.toArray();
  const localItems = await collectAllRealLocalItems(false);

  if (localItems.length > 0) {
    await pushInChunks(localItems);
  }

  const deletePayloads: SyncPushItemPayload[] = outboxSnapshot
    .filter((e) => e.action === 'delete' && !e.projectOwnerId)
    .map((e) => ({
      entityType: e.entityType,
      id: e.entityId,
      updatedAt: e.updatedAt,
      deletedAt: e.updatedAt,
    }));
  if (deletePayloads.length > 0) {
    await pushInChunks(deletePayloads);
  }

  if (outboxSnapshot.length > 0) {
    await db.transaction('rw', db.syncOutbox, async () => {
      for (const entry of outboxSnapshot) {
        const current = await db.syncOutbox.get(entry.key);
        if (current && current.updatedAt === entry.updatedAt && current.action === entry.action) {
          await db.syncOutbox.delete(entry.key);
        }
      }
    });
  }

  const pullRes = await api.pullSync(0);
  await applyPullToLocalDb(pullRes);

  const now = Date.now();
  const existingMeta = await db.syncMeta.get('state');
  await db.syncMeta.put({
    id: 'state',
    userId,
    user: existingMeta?.userId === userId ? existingMeta.user : undefined,
    lastCursor: pullRes.cursor,
    lastSyncedAt: now,
    pendingReplaceAll: false,
  });
  return now;
}

export async function performInitialLoginSync(userId: string): Promise<number> {
  return runExclusiveSync(() => doInitialLoginSync(userId));
}

export async function performIncrementalSync(userId: string): Promise<number> {
  return runExclusiveSync(async () => {
    const meta = await db.syncMeta.get('state');
    if (!meta || meta.userId !== userId) {
      return doInitialLoginSync(userId);
    }

    if (meta.pendingReplaceAll) {
      const items = await collectAllRealLocalItems(true);
      const replaceRes = await api.replaceSync(items);
      const now = Date.now();
      await db.transaction('rw', db.syncOutbox, db.syncMeta, async () => {
        await db.syncOutbox.clear();
        await db.syncMeta.put({
          ...meta,
          lastCursor: replaceRes.cursor,
          lastSyncedAt: now,
          pendingReplaceAll: false,
        });
      });
      return now;
    }

    const outboxSnapshot = await db.syncOutbox.toArray();
    if (outboxSnapshot.length > 0) {
      const now = Date.now();
      const personalPayloads: SyncPushItemPayload[] = [];
      const personalEntries: typeof outboxSnapshot = [];
      const sharedPayloads: SyncPushItemPayload[] = [];
      const sharedEntries: typeof outboxSnapshot = [];

      for (const entry of outboxSnapshot) {
        const isShared = Boolean(entry.projectOwnerId && entry.projectOwnerId !== userId);
        const targetPayloads = isShared ? sharedPayloads : personalPayloads;
        const targetEntries = isShared ? sharedEntries : personalEntries;

        if (entry.action === 'delete') {
          targetPayloads.push({
            entityType: entry.entityType,
            id: entry.entityId,
            updatedAt: entry.updatedAt,
            deletedAt: entry.updatedAt,
            projectOwnerId: entry.projectOwnerId,
          });
          targetEntries.push(entry);
          continue;
        }

        let itemPayload: SyncPushItemPayload | null = null;
        switch (entry.entityType) {
          case 'project': {
            const p = await db.projects.get(entry.entityId);
            if (p && !p.isSample) itemPayload = serializeProject(p, now);
            break;
          }
          case 'section': {
            const s = await db.sections.get(entry.entityId);
            if (s && !s.isSample) itemPayload = serializeSection(s, now);
            break;
          }
          case 'task': {
            const t = await db.tasks.get(entry.entityId);
            if (t && !t.isSample) itemPayload = serializeTask(t, now);
            break;
          }
          case 'label': {
            const l = await db.labels.get(entry.entityId);
            if (l && !l.isSample) itemPayload = serializeLabel(l, now);
            break;
          }
          case 'filter': {
            const f = await db.filters.get(entry.entityId);
            if (f && !f.isSample) itemPayload = serializeFilter(f, now);
            break;
          }
          case 'folder': {
            const folder = await db.folders.get(entry.entityId);
            if (folder && !folder.isSample) itemPayload = serializeFolder(folder, now);
            break;
          }
          case 'habit': {
            const h = await db.habits.get(entry.entityId);
            if (h) itemPayload = serializeHabit(h, now);
            break;
          }
          case 'habit_checkin': {
            const c = await db.habitCheckIns.get(entry.entityId);
            if (c) itemPayload = serializeHabitCheckIn(c, now);
            break;
          }
          case 'pomodoro': {
            const p = await db.pomodoro.get(entry.entityId);
            if (p) itemPayload = serializePomodoro(p, now);
            break;
          }
        }

        if (itemPayload) {
          targetPayloads.push(itemPayload);
        }
        targetEntries.push(entry);
      }

      if (personalPayloads.length > 0) {
        await pushInChunks(personalPayloads);
      }

      await db.transaction('rw', db.syncOutbox, async () => {
        for (const entry of personalEntries) {
          const current = await db.syncOutbox.get(entry.key);
          if (current && current.updatedAt === entry.updatedAt && current.action === entry.action) {
            await db.syncOutbox.delete(entry.key);
          }
        }
      });

      if (sharedPayloads.length > 0) {
        try {
          await pushInChunks(sharedPayloads);
        } catch (err) {
          // If shared permission was revoked while offline, discard rejected shared edits so pull heals state
          if (!(err instanceof ApiError && err.status === 403)) {
            throw err;
          }
        }

        await db.transaction('rw', db.syncOutbox, async () => {
          for (const entry of sharedEntries) {
            const current = await db.syncOutbox.get(entry.key);
            if (current && current.updatedAt === entry.updatedAt && current.action === entry.action) {
              await db.syncOutbox.delete(entry.key);
            }
          }
        });
      }
    }

    const pullRes = await api.pullSync(meta.lastCursor);
    await applyPullToLocalDb(pullRes);

    const syncedAt = Date.now();
    await db.syncMeta.put({
      ...meta,
      lastCursor: pullRes.cursor,
      lastSyncedAt: syncedAt,
      pendingReplaceAll: false,
    });
    return syncedAt;
  });
}

export async function collectPendingRealtimeItems(): Promise<SyncPushItemPayload[]> {
  const outboxEntries = await db.syncOutbox.toArray();
  if (outboxEntries.length === 0) return [];

  const now = Date.now();
  const items: SyncPushItemPayload[] = [];

  for (const entry of outboxEntries) {
    if (entry.action === 'delete') {
      let extraData: Record<string, unknown> | undefined;
      if (entry.entityType === 'task') {
        const existingTask = await db.tasks.get(entry.entityId);
        if (existingTask) extraData = { projectId: existingTask.projectId };
      } else if (entry.entityType === 'section') {
        const existingSection = await db.sections.get(entry.entityId);
        if (existingSection) extraData = { projectId: existingSection.projectId };
      }
      items.push({
        entityType: entry.entityType,
        id: entry.entityId,
        updatedAt: entry.updatedAt,
        deletedAt: entry.updatedAt,
        projectOwnerId: entry.projectOwnerId,
        data: extraData,
      });
      continue;
    }

    switch (entry.entityType) {
      case 'project': {
        const p = await db.projects.get(entry.entityId);
        if (p && !p.isSample) items.push(serializeProject(p, now));
        break;
      }
      case 'section': {
        const s = await db.sections.get(entry.entityId);
        if (s && !s.isSample) items.push(serializeSection(s, now));
        break;
      }
      case 'task': {
        const t = await db.tasks.get(entry.entityId);
        if (t && !t.isSample) items.push(serializeTask(t, now));
        break;
      }
      case 'label': {
        const l = await db.labels.get(entry.entityId);
        if (l && !l.isSample) items.push(serializeLabel(l, now));
        break;
      }
      case 'filter': {
        const f = await db.filters.get(entry.entityId);
        if (f && !f.isSample) items.push(serializeFilter(f, now));
        break;
      }
      case 'folder': {
        const folder = await db.folders.get(entry.entityId);
        if (folder && !folder.isSample) items.push(serializeFolder(folder, now));
        break;
      }
      case 'habit': {
        const h = await db.habits.get(entry.entityId);
        if (h) items.push(serializeHabit(h, now));
        break;
      }
      case 'habit_checkin': {
        const c = await db.habitCheckIns.get(entry.entityId);
        if (c) items.push(serializeHabitCheckIn(c, now));
        break;
      }
      case 'pomodoro': {
        const p = await db.pomodoro.get(entry.entityId);
        if (p) items.push(serializePomodoro(p, now));
        break;
      }
    }
  }

  return items;
}

export async function applyRealtimeItemsPatch(
  items: SyncPushItemPayload[],
  currentUserId: string,
  actor?: { userId: string; username: string }
): Promise<{ applied: number; needsFullSync: boolean }> {
  if (items.length === 0) return { applied: 0, needsFullSync: false };

  let applied = 0;
  let needsFullSync = false;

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
    ],
    async () => {
      for (const item of items) {
        const pending = await db.syncOutbox.get(`${item.entityType}:${item.id}`);
        if (pending && pending.updatedAt > item.updatedAt) {
          continue;
        }

        const isDeleted = item.deletedAt !== undefined && item.deletedAt !== null;
        const isSharedOwner = Boolean(item.projectOwnerId && item.projectOwnerId !== currentUserId);
        const projectOwnerId = isSharedOwner ? item.projectOwnerId : undefined;
        const data = item.data ?? {};

        if (isDeleted) {
          switch (item.entityType) {
            case 'project':
              if (item.id !== INBOX_PROJECT_ID) {
                const existing = await db.projects.get(item.id);
                if (!existing || (existing.updatedAt ?? 0) <= item.updatedAt) {
                  await db.projects.delete(item.id);
                  applied += 1;
                }
              }
              break;
            case 'section': {
              const existing = await db.sections.get(item.id);
              if (!existing || (existing.updatedAt ?? 0) <= item.updatedAt) {
                await db.sections.delete(item.id);
                applied += 1;
              }
              break;
            }
            case 'task': {
              const existing = await db.tasks.get(item.id);
              if (!existing || (existing.updatedAt ?? 0) <= item.updatedAt) {
                await db.tasks.delete(item.id);
                applied += 1;
              }
              break;
            }
            case 'label': {
              const existing = await db.labels.get(item.id);
              if (!existing || (existing.updatedAt ?? 0) <= item.updatedAt) {
                await db.labels.delete(item.id);
                applied += 1;
              }
              break;
            }
            case 'filter': {
              const existing = await db.filters.get(item.id);
              if (!existing || (existing.updatedAt ?? 0) <= item.updatedAt) {
                await db.filters.delete(item.id);
                applied += 1;
              }
              break;
            }
            case 'folder': {
              const existing = await db.folders.get(item.id);
              if (!existing || (existing.updatedAt ?? 0) <= item.updatedAt) {
                await db.folders.delete(item.id);
                applied += 1;
              }
              break;
            }
            case 'habit': {
              const existing = await db.habits.get(item.id);
              if (!existing || (existing.updatedAt ?? 0) <= item.updatedAt) {
                await db.habits.delete(item.id);
                applied += 1;
              }
              break;
            }
            case 'habit_checkin': {
              const existing = await db.habitCheckIns.get(item.id);
              if (!existing || (existing.updatedAt ?? 0) <= item.updatedAt) {
                await db.habitCheckIns.delete(item.id);
                applied += 1;
              }
              break;
            }
          }
          continue;
        }

        switch (item.entityType) {
          case 'task': {
            const existing = await db.tasks.get(item.id);
            if (existing && (existing.updatedAt ?? 0) > item.updatedAt) break;
            if (typeof data.title !== 'string' || typeof data.projectId !== 'string') break;

            const rawViewProject = await db.projects.get(data.projectId);
            if (isSharedOwner && !rawViewProject) {
              needsFullSync = true;
            }

            await db.tasks.put({
              id: item.id,
              title: data.title,
              description: typeof data.description === 'string' ? data.description : '',
              projectId: data.projectId,
              projectOwnerId,
              sectionId: typeof data.sectionId === 'string' ? data.sectionId : null,
              parentId: typeof data.parentId === 'string' ? data.parentId : null,
              priority:
                data.priority === 1 || data.priority === 2 || data.priority === 3 || data.priority === 4
                  ? (data.priority as Priority)
                  : 4,
              dueDate: typeof data.dueDate === 'string' ? data.dueDate : null,
              dueTime: typeof data.dueTime === 'string' ? data.dueTime : null,
              recurrence: (data.recurrence as RecurrenceRule | null | undefined) ?? null,
              labelIds: isSharedOwner
                ? []
                : Array.isArray(data.labelIds)
                  ? data.labelIds.filter((x): x is string => typeof x === 'string')
                  : [],
              isCompleted: Boolean(data.isCompleted),
              completedAt: typeof data.completedAt === 'number' ? data.completedAt : null,
              order: typeof data.order === 'number' ? data.order : 0,
              kanbanStatus:
                data.kanbanStatus === 'todo' ||
                data.kanbanStatus === 'in_progress' ||
                data.kanbanStatus === 'done'
                  ? (data.kanbanStatus as KanbanStatus)
                  : null,
              estimatedMinutes:
                typeof data.estimatedMinutes === 'number' ? data.estimatedMinutes : null,
              notifiedAt: existing?.notifiedAt ?? null,
              createdByUserId:
                existing?.createdByUserId ??
                (typeof data.createdByUserId === 'string' ? data.createdByUserId : actor?.userId ?? null),
              createdByUsername:
                existing?.createdByUsername ??
                (typeof data.createdByUsername === 'string'
                  ? data.createdByUsername
                  : actor?.username ?? null),
              assignedToUserId:
                typeof data.assignedToUserId === 'string' ? data.assignedToUserId : null,
              assignedToUsername:
                typeof data.assignedToUsername === 'string' ? data.assignedToUsername : null,
              createdAt: typeof data.createdAt === 'number' ? data.createdAt : item.updatedAt,
              updatedAt: item.updatedAt,
              isSample: false,
            });
            applied += 1;
            break;
          }

          case 'section': {
            const existing = await db.sections.get(item.id);
            if (existing && (existing.updatedAt ?? 0) > item.updatedAt) break;
            if (typeof data.projectId !== 'string' || typeof data.name !== 'string') break;

            await db.sections.put({
              id: item.id,
              projectId: data.projectId,
              projectOwnerId,
              name: data.name,
              order: typeof data.order === 'number' ? data.order : 0,
              collapsed: Boolean(data.collapsed),
              createdAt: typeof data.createdAt === 'number' ? data.createdAt : item.updatedAt,
              updatedAt: item.updatedAt,
              isSample: false,
            });
            applied += 1;
            break;
          }

          case 'project': {
            const existing = await db.projects.get(item.id);
            if (existing && (existing.updatedAt ?? 0) > item.updatedAt) break;
            if (isSharedOwner && !existing) {
              needsFullSync = true;
              break;
            }
            if (typeof data.name !== 'string') break;

            const viewMode =
              data.viewMode === 'workflow' || data.viewMode === 'board' || data.viewMode === 'list'
                ? data.viewMode
                : 'list';

            await db.projects.put({
              id: item.id,
              name: data.name,
              color: typeof data.color === 'string' ? data.color : '#246FE0',
              emoji: typeof data.emoji === 'string' ? data.emoji : null,
              folderId: typeof data.folderId === 'string' ? data.folderId : null,
              isFavorite: Boolean(data.isFavorite),
              isInbox: item.id === INBOX_PROJECT_ID ? true : Boolean(data.isInbox),
              viewMode: isSharedOwner && existing ? existing.viewMode : viewMode,
              order: typeof data.order === 'number' ? data.order : 0,
              createdAt: typeof data.createdAt === 'number' ? data.createdAt : item.updatedAt,
              updatedAt: item.updatedAt,
              isSample: false,
              ownerId: isSharedOwner ? item.projectOwnerId : existing?.ownerId,
              ownerUsername: existing?.ownerUsername,
              shareRole: isSharedOwner ? (existing?.shareRole ?? 'viewer') : 'owner',
              sharedCount: isSharedOwner ? existing?.sharedCount : (existing?.sharedCount ?? 0),
              members: existing?.members,
            });
            applied += 1;
            break;
          }

          case 'folder': {
            const existing = await db.folders.get(item.id);
            if (existing && (existing.updatedAt ?? 0) > item.updatedAt) break;
            if (isSharedOwner && !existing) {
              needsFullSync = true;
              break;
            }
            if (typeof data.name !== 'string') break;

            await db.folders.put({
              id: item.id,
              name: data.name,
              color: typeof data.color === 'string' ? data.color : '#246FE0',
              emoji: typeof data.emoji === 'string' ? data.emoji : null,
              collapsed: isSharedOwner && existing ? existing.collapsed : Boolean(data.collapsed),
              order: typeof data.order === 'number' ? data.order : 0,
              createdAt: typeof data.createdAt === 'number' ? data.createdAt : item.updatedAt,
              updatedAt: item.updatedAt,
              isSample: false,
              ownerId: isSharedOwner ? item.projectOwnerId : existing?.ownerId,
              ownerUsername: existing?.ownerUsername,
              shareRole: isSharedOwner ? (existing?.shareRole ?? 'viewer') : 'owner',
              sharedCount: isSharedOwner ? existing?.sharedCount : (existing?.sharedCount ?? 0),
            });
            applied += 1;
            break;
          }

          case 'label': {
            const existing = await db.labels.get(item.id);
            if (existing && (existing.updatedAt ?? 0) > item.updatedAt) break;
            if (typeof data.name !== 'string') break;
            await db.labels.put({
              id: item.id,
              name: data.name,
              color: typeof data.color === 'string' ? data.color : '#246FE0',
              isFavorite: Boolean(data.isFavorite),
              order: typeof data.order === 'number' ? data.order : 0,
              updatedAt: item.updatedAt,
              isSample: false,
            });
            applied += 1;
            break;
          }

          case 'filter': {
            const existing = await db.filters.get(item.id);
            if (existing && (existing.updatedAt ?? 0) > item.updatedAt) break;
            if (typeof data.name !== 'string' || typeof data.query !== 'string') break;
            await db.filters.put({
              id: item.id,
              name: data.name,
              query: data.query,
              color: typeof data.color === 'string' ? data.color : '#246FE0',
              isFavorite: Boolean(data.isFavorite),
              order: typeof data.order === 'number' ? data.order : 0,
              updatedAt: item.updatedAt,
              isSample: false,
            });
            applied += 1;
            break;
          }

          case 'habit': {
            const existing = await db.habits.get(item.id);
            if (existing && (existing.updatedAt ?? 0) > item.updatedAt) break;
            if (typeof data.name !== 'string' || !data.frequency) break;
            await db.habits.put({
              id: item.id,
              name: data.name,
              description: typeof data.description === 'string' ? data.description : '',
              icon: typeof data.icon === 'string' ? data.icon : '✨',
              color: typeof data.color === 'string' ? data.color : '#DC4C3E',
              frequency: data.frequency as Habit['frequency'],
              goalType: data.goalType === 'quantitative' ? 'quantitative' : 'binary',
              targetValue: typeof data.targetValue === 'number' ? data.targetValue : 1,
              stepValue: typeof data.stepValue === 'number' ? data.stepValue : 1,
              unit: typeof data.unit === 'string' ? data.unit : '',
              autoLog: Boolean(data.autoLog),
              reminders: Array.isArray(data.reminders)
                ? data.reminders.filter((x): x is string => typeof x === 'string')
                : [],
              timeOfDay:
                data.timeOfDay === 'morning' ||
                data.timeOfDay === 'afternoon' ||
                data.timeOfDay === 'evening'
                  ? data.timeOfDay
                  : 'anytime',
              pomodoroMinutes:
                typeof data.pomodoroMinutes === 'number' ? data.pomodoroMinutes : null,
              archived: Boolean(data.archived),
              order: typeof data.order === 'number' ? data.order : 0,
              createdAt: typeof data.createdAt === 'number' ? data.createdAt : item.updatedAt,
              updatedAt: item.updatedAt,
            });
            applied += 1;
            break;
          }

          case 'habit_checkin': {
            const existing = await db.habitCheckIns.get(item.id);
            if (existing && (existing.updatedAt ?? 0) > item.updatedAt) break;
            if (typeof data.habitId !== 'string' || typeof data.date !== 'string') break;
            await db.habitCheckIns.put({
              id: item.id,
              habitId: data.habitId,
              date: data.date,
              value: typeof data.value === 'number' ? data.value : 0,
              completed: Boolean(data.completed),
              note: typeof data.note === 'string' ? data.note : '',
              focusMinutes: typeof data.focusMinutes === 'number' ? data.focusMinutes : 0,
              updatedAt: item.updatedAt,
            });
            applied += 1;
            break;
          }

          case 'pomodoro': {
            if (item.id !== 'default') break;
            const existing = await db.pomodoro.get('default');
            if (existing && existing.updatedAt > item.updatedAt) break;
            const validPhase: PomodoroPhase | null =
              data.phase === 'focus' || data.phase === 'shortBreak' || data.phase === 'longBreak'
                ? data.phase
                : null;
            if (!validPhase || typeof data.secondsLeft !== 'number') break;
            const rawDur = (data.durations ?? {}) as Partial<PomodoroState['durations']>;
            const durations = {
              focus:
                typeof rawDur.focus === 'number' && Number.isFinite(rawDur.focus)
                  ? Math.min(180, Math.max(1, Math.round(rawDur.focus)))
                  : 25,
              shortBreak:
                typeof rawDur.shortBreak === 'number' && Number.isFinite(rawDur.shortBreak)
                  ? Math.min(180, Math.max(1, Math.round(rawDur.shortBreak)))
                  : 5,
              longBreak:
                typeof rawDur.longBreak === 'number' && Number.isFinite(rawDur.longBreak)
                  ? Math.min(180, Math.max(1, Math.round(rawDur.longBreak)))
                  : 15,
            };
            await db.pomodoro.put({
              id: 'default',
              phase: validPhase,
              secondsLeft: Math.max(0, Math.floor(data.secondsLeft)),
              endTimeMs:
                typeof data.endTimeMs === 'number' && Number.isFinite(data.endTimeMs)
                  ? Math.floor(data.endTimeMs)
                  : null,
              isRunning: Boolean(data.isRunning),
              taskId: typeof data.taskId === 'string' ? data.taskId : null,
              habitId: typeof data.habitId === 'string' ? data.habitId : null,
              completedPomodoros:
                typeof data.completedPomodoros === 'number' && data.completedPomodoros >= 0
                  ? Math.floor(data.completedPomodoros)
                  : 0,
              sessionMinutes:
                typeof data.sessionMinutes === 'number' && data.sessionMinutes >= 1
                  ? Math.floor(data.sessionMinutes)
                  : durations.focus,
              durations,
              controllerClientId:
                typeof data.controllerClientId === 'string' ? data.controllerClientId : null,
              updatedAt: item.updatedAt,
            });
            applied += 1;
            break;
          }
        }
      }
    }
  );

  return { applied, needsFullSync };
}
