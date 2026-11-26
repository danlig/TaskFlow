import { api, type SyncPullResponse, type SyncPushItemPayload } from '../api/client';
import { INBOX_PROJECT_ID, type Label, type Project, type SavedFilter, type Section, type Task } from '../types/todo';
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
      labelIds: t.labelIds,
      isCompleted: t.isCompleted,
      completedAt: t.completedAt,
      order: t.order,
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

async function collectAllRealLocalItems(includeDefaultInbox: boolean): Promise<SyncPushItemPayload[]> {
  const now = Date.now();
  const [projects, sections, tasks, labels, filters] = await Promise.all([
    db.projects.toArray(),
    db.sections.toArray(),
    db.tasks.toArray(),
    db.labels.toArray(),
    db.filters.toArray(),
  ]);

  const items: SyncPushItemPayload[] = [];
  for (const p of projects) {
    if (p.isSample) continue;
    if (p.id === INBOX_PROJECT_ID && !includeDefaultInbox && (p.updatedAt ?? 0) === 0) {
      continue;
    }
    items.push(serializeProject(p, now));
  }
  for (const s of sections) {
    if (!s.isSample) items.push(serializeSection(s, now));
  }
  for (const t of tasks) {
    if (!t.isSample) items.push(serializeTask(t, now));
  }
  for (const l of labels) {
    if (!l.isSample) items.push(serializeLabel(l, now));
  }
  for (const f of filters) {
    if (!f.isSample) items.push(serializeFilter(f, now));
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

  await db.transaction(
    'rw',
    [db.projects, db.sections, db.tasks, db.labels, db.filters],
    async () => {
      if (pull.full) {
        const keepIfPending = <T extends { id: string }>(
          keyPrefix: string,
          remoteIds: Set<string>,
          localRows: T[]
        ) =>
          localRows
            .filter((row) => !remoteIds.has(row.id) && !pendingByKey.has(`${keyPrefix}:${row.id}`))
            .map((row) => row.id);

        const [localProjs, localSecs, localTasks, localLabels, localFilters] = await Promise.all([
          db.projects.toArray(),
          db.sections.toArray(),
          db.tasks.toArray(),
          db.labels.toArray(),
          db.filters.toArray(),
        ]);

        const delProjs = keepIfPending(
          'project',
          new Set(pull.projects.map((p) => p.id)),
          localProjs
        ).filter((id) => id !== INBOX_PROJECT_ID);
        const delSecs = keepIfPending('section', new Set(pull.sections.map((s) => s.id)), localSecs);
        const delTasks = keepIfPending('task', new Set(pull.tasks.map((t) => t.id)), localTasks);
        const delLabels = keepIfPending('label', new Set(pull.labels.map((l) => l.id)), localLabels);
        const delFilters = keepIfPending(
          'filter',
          new Set(pull.filters.map((f) => f.id)),
          localFilters
        );

        await Promise.all([
          delProjs.length > 0 ? db.projects.bulkDelete(delProjs) : Promise.resolve(),
          delSecs.length > 0 ? db.sections.bulkDelete(delSecs) : Promise.resolve(),
          delTasks.length > 0 ? db.tasks.bulkDelete(delTasks) : Promise.resolve(),
          delLabels.length > 0 ? db.labels.bulkDelete(delLabels) : Promise.resolve(),
          delFilters.length > 0 ? db.filters.bulkDelete(delFilters) : Promise.resolve(),
        ]);
      }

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
            isFavorite: p.isFavorite,
            isInbox: p.id === INBOX_PROJECT_ID ? true : p.isInbox,
            viewMode: p.viewMode,
            order: p.order,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
            isSample: false,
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
            notifiedAt: existing?.notifiedAt ?? null,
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
    .filter((e) => e.action === 'delete')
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
      const payloads: SyncPushItemPayload[] = [];
      const sentEntries: typeof outboxSnapshot = [];

      for (const entry of outboxSnapshot) {
        if (entry.action === 'delete') {
          payloads.push({
            entityType: entry.entityType,
            id: entry.entityId,
            updatedAt: entry.updatedAt,
            deletedAt: entry.updatedAt,
          });
          sentEntries.push(entry);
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
        }

        if (itemPayload) {
          payloads.push(itemPayload);
        }
        sentEntries.push(entry);
      }

      if (payloads.length > 0) {
        await pushInChunks(payloads);
      }

      await db.transaction('rw', db.syncOutbox, async () => {
        for (const entry of sentEntries) {
          const current = await db.syncOutbox.get(entry.key);
          if (current && current.updatedAt === entry.updatedAt && current.action === entry.action) {
            await db.syncOutbox.delete(entry.key);
          }
        }
      });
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
