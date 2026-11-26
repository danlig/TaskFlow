import type { D1PreparedStatement } from '@cloudflare/workers-types';
import {
  authenticateRequest,
  jsonResponse,
  readJsonBody,
  withRefreshedCookie,
} from '../security.ts';
import type { Env, ShareRole, SyncEntityType, SyncPushItem } from '../types.ts';

const SYNC_BODY_MAX_BYTES = 2 * 1024 * 1024;
const MAX_PUSH_ITEMS = 500;
const MAX_REPLACE_ITEMS = 2500;
const ENTITY_ID_REGEX = /^[a-zA-Z0-9._:-]{1,128}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HHMM_REGEX = /^\d{2}:\d{2}$/;
const VALID_ENTITY_TYPES = new Set<SyncEntityType>(['project', 'section', 'task', 'label', 'filter']);

interface DbProjectRow {
  id: string;
  name: string;
  color: string;
  is_favorite: number;
  is_inbox: number;
  view_mode: 'list' | 'board';
  board_layout: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface DbSectionRow {
  id: string;
  project_id: string;
  name: string;
  sort_order: number;
  collapsed: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface DbTaskRow {
  id: string;
  title: string;
  description: string;
  project_id: string;
  section_id: string | null;
  parent_id: string | null;
  priority: 1 | 2 | 3 | 4;
  due_date: string | null;
  due_time: string | null;
  recurrence_json: string | null;
  label_ids_json: string;
  is_completed: number;
  completed_at: number | null;
  sort_order: number;
  kanban_status: 'todo' | 'in_progress' | 'done' | null;
  estimated_minutes: number | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface DbLabelRow {
  id: string;
  name: string;
  color: string;
  is_favorite: number;
  sort_order: number;
  updated_at: number;
  deleted_at: number | null;
}

interface DbFilterRow {
  id: string;
  name: string;
  query: string;
  color: string;
  is_favorite: number;
  sort_order: number;
  updated_at: number;
  deleted_at: number | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clampTimestamp(value: unknown, now: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.floor(value), now + 60_000);
}

function validateId(value: unknown): string | null {
  if (typeof value !== 'string' || !ENTITY_ID_REGEX.test(value)) return null;
  return value;
}

function validateNullableId(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, value: null };
  const id = validateId(value);
  return id ? { ok: true, value: id } : { ok: false };
}

function validateString(value: unknown, minLen: number, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) return null;
  return trimmed;
}

function validateRawString(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > maxLen) return null;
  return value;
}

function validateNumber(value: unknown, fallback = 0): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

function validateRecurrence(raw: unknown): { ok: true; json: string | null } | { ok: false } {
  if (raw === null || raw === undefined) return { ok: true, json: null };
  if (!isRecord(raw)) return { ok: false };
  const type = raw.type;
  if (type !== 'daily' && type !== 'weekly' && type !== 'monthly' && type !== 'yearly') {
    return { ok: false };
  }
  const interval = raw.interval;
  if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 1 || interval > 365) {
    return { ok: false };
  }
  let daysOfWeek: number[] | undefined;
  if (raw.daysOfWeek !== undefined) {
    if (!Array.isArray(raw.daysOfWeek) || raw.daysOfWeek.length > 7) return { ok: false };
    const cleanDays: number[] = [];
    for (const d of raw.daysOfWeek) {
      if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 6) return { ok: false };
      cleanDays.push(d);
    }
    daysOfWeek = cleanDays;
  }
  return {
    ok: true,
    json: JSON.stringify(daysOfWeek ? { type, interval, daysOfWeek } : { type, interval }),
  };
}

function buildUpsertStatement(
  env: Env,
  userId: string,
  seq: number,
  rawItem: unknown,
  now: number,
  useLww: boolean
): D1PreparedStatement | null {
  if (!isRecord(rawItem)) return null;
  const entityType = rawItem.entityType;
  if (typeof entityType !== 'string' || !VALID_ENTITY_TYPES.has(entityType as SyncEntityType)) {
    return null;
  }
  const id = validateId(rawItem.id);
  const updatedAt = clampTimestamp(rawItem.updatedAt, now);
  if (!id || updatedAt === null) return null;

  const isDeleted = rawItem.deletedAt !== undefined && rawItem.deletedAt !== null;
  const deletedAt = isDeleted ? clampTimestamp(rawItem.deletedAt, now) : null;
  if (isDeleted && deletedAt === null) return null;

  // Inbox project cannot be deleted
  if (entityType === 'project' && id === 'inbox' && isDeleted) {
    return null;
  }

  const lwwClause = useLww ? 'WHERE excluded.updated_at >= ' : '';

  if (isDeleted) {
    const tableMap: Record<SyncEntityType, string> = {
      project: 'user_projects',
      section: 'user_sections',
      task: 'user_tasks',
      label: 'user_labels',
      filter: 'user_filters',
    };
    const table = tableMap[entityType as SyncEntityType];
    return env.DB.prepare(
      `UPDATE ${table}
       SET deleted_at = ?, updated_at = ?, sync_seq = ?
       WHERE user_id = ? AND id = ? ${useLww ? 'AND ? >= updated_at' : ''}`
    ).bind(...(useLww ? [deletedAt, updatedAt, seq, userId, id, updatedAt] : [deletedAt, updatedAt, seq, userId, id]));
  }

  const data = rawItem.data;
  if (!isRecord(data)) return null;

  switch (entityType as SyncEntityType) {
    case 'project': {
      const name = validateString(data.name, 1, 200);
      const color = validateString(data.color ?? '#246FE0', 1, 32);
      const rawViewMode =
        data.viewMode === 'workflow'
          ? 'workflow'
          : data.viewMode === 'board'
            ? 'board'
            : data.viewMode === 'list'
              ? 'list'
              : null;
      const order = validateNumber(data.order, 0);
      const createdAt = clampTimestamp(data.createdAt ?? updatedAt, now);
      if (!name || !color || !rawViewMode || order === null || createdAt === null) return null;
      const dbViewMode = rawViewMode === 'list' ? 'list' : 'board';
      const boardLayout = rawViewMode === 'workflow' ? 'workflow' : rawViewMode === 'board' ? 'board' : null;
      const isInbox = id === 'inbox' ? 1 : data.isInbox ? 1 : 0;
      const isFavorite = data.isFavorite ? 1 : 0;

      return env.DB.prepare(
        `INSERT INTO user_projects (
           user_id, id, name, color, is_favorite, is_inbox, view_mode, board_layout, sort_order, created_at, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, id) DO UPDATE SET
           name = excluded.name,
           color = excluded.color,
           is_favorite = excluded.is_favorite,
           is_inbox = excluded.is_inbox,
           view_mode = excluded.view_mode,
           board_layout = excluded.board_layout,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq,
           deleted_at = NULL
         ${useLww ? `${lwwClause}user_projects.updated_at` : ''}`
      ).bind(userId, id, name, color, isFavorite, isInbox, dbViewMode, boardLayout, order, createdAt, updatedAt, seq);
    }

    case 'section': {
      const projectId = validateId(data.projectId);
      const name = validateString(data.name, 1, 200);
      const order = validateNumber(data.order, 0);
      const createdAt = clampTimestamp(data.createdAt ?? updatedAt, now);
      if (!projectId || !name || order === null || createdAt === null) return null;
      const collapsed = data.collapsed ? 1 : 0;

      return env.DB.prepare(
        `INSERT INTO user_sections (
           user_id, id, project_id, name, sort_order, collapsed, created_at, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, id) DO UPDATE SET
           project_id = excluded.project_id,
           name = excluded.name,
           sort_order = excluded.sort_order,
           collapsed = excluded.collapsed,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq,
           deleted_at = NULL
         ${useLww ? `${lwwClause}user_sections.updated_at` : ''}`
      ).bind(userId, id, projectId, name, order, collapsed, createdAt, updatedAt, seq);
    }

    case 'task': {
      const title = validateString(data.title, 1, 1000);
      const description = validateRawString(data.description ?? '', 10_000);
      const projectId = validateId(data.projectId);
      const sectionIdRes = validateNullableId(data.sectionId);
      const parentIdRes = validateNullableId(data.parentId);
      const priority = data.priority;
      if (
        !title ||
        description === null ||
        !projectId ||
        !sectionIdRes.ok ||
        !parentIdRes.ok ||
        (priority !== 1 && priority !== 2 && priority !== 3 && priority !== 4)
      ) {
        return null;
      }

      const dueDate =
        data.dueDate === null || data.dueDate === undefined
          ? null
          : typeof data.dueDate === 'string' && ISO_DATE_REGEX.test(data.dueDate)
            ? data.dueDate
            : undefined;
      const dueTime =
        data.dueTime === null || data.dueTime === undefined
          ? null
          : typeof data.dueTime === 'string' && TIME_HHMM_REGEX.test(data.dueTime)
            ? data.dueTime
            : undefined;
      if (dueDate === undefined || dueTime === undefined) return null;

      const recRes = validateRecurrence(data.recurrence);
      if (!recRes.ok) return null;

      if (!Array.isArray(data.labelIds) || data.labelIds.length > 50) return null;
      const labelIds: string[] = [];
      for (const lid of data.labelIds) {
        const cleanLid = validateId(lid);
        if (!cleanLid) return null;
        labelIds.push(cleanLid);
      }

      const isCompleted = data.isCompleted ? 1 : 0;
      const completedAt =
        data.completedAt === null || data.completedAt === undefined
          ? null
          : clampTimestamp(data.completedAt, now);
      if (data.completedAt !== null && data.completedAt !== undefined && completedAt === null) {
        return null;
      }

      const order = validateNumber(data.order, 0);
      const createdAt = clampTimestamp(data.createdAt ?? updatedAt, now);
      if (order === null || createdAt === null) return null;

      const kanbanStatus =
        data.kanbanStatus === null || data.kanbanStatus === undefined
          ? null
          : data.kanbanStatus === 'todo' ||
              data.kanbanStatus === 'in_progress' ||
              data.kanbanStatus === 'done'
            ? data.kanbanStatus
            : undefined;
      if (kanbanStatus === undefined) return null;

      const estimatedMinutes =
        data.estimatedMinutes === null || data.estimatedMinutes === undefined
          ? null
          : typeof data.estimatedMinutes === 'number' &&
              Number.isInteger(data.estimatedMinutes) &&
              data.estimatedMinutes >= 5 &&
              data.estimatedMinutes <= 480
            ? data.estimatedMinutes
            : undefined;
      if (estimatedMinutes === undefined) return null;

      return env.DB.prepare(
        `INSERT INTO user_tasks (
           user_id, id, title, description, project_id, section_id, parent_id, priority,
           due_date, due_time, recurrence_json, label_ids_json, is_completed, completed_at,
           sort_order, kanban_status, estimated_minutes, created_at, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, id) DO UPDATE SET
           title = excluded.title,
           description = excluded.description,
           project_id = excluded.project_id,
           section_id = excluded.section_id,
           parent_id = excluded.parent_id,
           priority = excluded.priority,
           due_date = excluded.due_date,
           due_time = excluded.due_time,
           recurrence_json = excluded.recurrence_json,
           label_ids_json = excluded.label_ids_json,
           is_completed = excluded.is_completed,
           completed_at = excluded.completed_at,
           sort_order = excluded.sort_order,
           kanban_status = excluded.kanban_status,
           estimated_minutes = excluded.estimated_minutes,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq,
           deleted_at = NULL
         ${useLww ? `${lwwClause}user_tasks.updated_at` : ''}`
      ).bind(
        userId,
        id,
        title,
        description,
        projectId,
        sectionIdRes.value,
        parentIdRes.value,
        priority,
        dueDate,
        dueTime,
        recRes.json,
        JSON.stringify(labelIds),
        isCompleted,
        completedAt,
        order,
        kanbanStatus,
        estimatedMinutes,
        createdAt,
        updatedAt,
        seq
      );
    }

    case 'label': {
      const name = validateString(data.name, 1, 100);
      const color = validateString(data.color ?? '#808080', 1, 32);
      const order = validateNumber(data.order, 0);
      if (!name || !color || order === null) return null;
      const isFavorite = data.isFavorite ? 1 : 0;

      return env.DB.prepare(
        `INSERT INTO user_labels (
           user_id, id, name, color, is_favorite, sort_order, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, id) DO UPDATE SET
           name = excluded.name,
           color = excluded.color,
           is_favorite = excluded.is_favorite,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq,
           deleted_at = NULL
         ${useLww ? `${lwwClause}user_labels.updated_at` : ''}`
      ).bind(userId, id, name, color, isFavorite, order, updatedAt, seq);
    }

    case 'filter': {
      const name = validateString(data.name, 1, 100);
      const query = validateRawString(data.query ?? '', 500);
      const color = validateString(data.color ?? '#808080', 1, 32);
      const order = validateNumber(data.order, 0);
      if (!name || query === null || !color || order === null) return null;
      const isFavorite = data.isFavorite ? 1 : 0;

      return env.DB.prepare(
        `INSERT INTO user_filters (
           user_id, id, name, query, color, is_favorite, sort_order, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, id) DO UPDATE SET
           name = excluded.name,
           query = excluded.query,
           color = excluded.color,
           is_favorite = excluded.is_favorite,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq,
           deleted_at = NULL
         ${useLww ? `${lwwClause}user_filters.updated_at` : ''}`
      ).bind(userId, id, name, query, color, isFavorite, order, updatedAt, seq);
    }
  }
}

async function allocateNextSeq(env: Env, userId: string): Promise<number> {
  await env.DB.prepare(`INSERT OR IGNORE INTO user_sync_state (user_id, current_seq) VALUES (?, 0)`)
    .bind(userId)
    .run();

  const row = await env.DB.prepare(
    `UPDATE user_sync_state SET current_seq = current_seq + 1 WHERE user_id = ? RETURNING current_seq`
  )
    .bind(userId)
    .first<{ current_seq: number }>();

  return row?.current_seq ?? 1;
}

export async function handleSyncRoute(
  request: Request,
  env: Env,
  pathname: string
): Promise<Response | null> {
  if (!pathname.startsWith('/api/sync')) {
    return null;
  }

  const auth = await authenticateRequest(request, env);
  if (!auth) {
    return jsonResponse({ error: 'Autenticazione richiesta.' }, { status: 401 });
  }

  const userId = auth.user.id;

  if (pathname === '/api/sync' && request.method === 'GET') {
    const url = new URL(request.url);
    const sinceRaw = Number(url.searchParams.get('since') ?? '0');
    const since = Number.isInteger(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
    const isFull = since === 0;

    await env.DB.prepare(`INSERT OR IGNORE INTO user_sync_state (user_id, current_seq) VALUES (?, 0)`)
      .bind(userId)
      .run();

    const stateRow = await env.DB.prepare(
      `SELECT current_seq FROM user_sync_state WHERE user_id = ? LIMIT 1`
    )
      .bind(userId)
      .first<{ current_seq: number }>();
    const cursor = stateRow?.current_seq ?? 0;

    const filterClause = isFull ? 'deleted_at IS NULL' : 'sync_seq > ?';
    const bindParams = isFull ? [userId] : [userId, since];

    const [projRes, secRes, taskRes, lblRes, fltRes, sharedCountsRes, sharedProjRes, sharedSecRes, sharedTaskRes] =
      await env.DB.batch([
        env.DB.prepare(
          `SELECT id, name, color, is_favorite, is_inbox, view_mode, board_layout, sort_order, created_at, updated_at, deleted_at
           FROM user_projects WHERE user_id = ? AND ${filterClause}`
        ).bind(...bindParams),
        env.DB.prepare(
          `SELECT id, project_id, name, sort_order, collapsed, created_at, updated_at, deleted_at
           FROM user_sections WHERE user_id = ? AND ${filterClause}`
        ).bind(...bindParams),
        env.DB.prepare(
          `SELECT id, title, description, project_id, section_id, parent_id, priority, due_date, due_time,
                  recurrence_json, label_ids_json, is_completed, completed_at, sort_order, kanban_status, estimated_minutes, created_at, updated_at, deleted_at
           FROM user_tasks WHERE user_id = ? AND ${filterClause}`
        ).bind(...bindParams),
        env.DB.prepare(
          `SELECT id, name, color, is_favorite, sort_order, updated_at, deleted_at
           FROM user_labels WHERE user_id = ? AND ${filterClause}`
        ).bind(...bindParams),
        env.DB.prepare(
          `SELECT id, name, query, color, is_favorite, sort_order, updated_at, deleted_at
           FROM user_filters WHERE user_id = ? AND ${filterClause}`
        ).bind(...bindParams),
        env.DB.prepare(
          `SELECT ps.project_id, COUNT(*) AS cnt
           FROM project_shares ps
           INNER JOIN users u ON u.id = ps.shared_with_user_id
           WHERE ps.project_owner_id = ? AND u.status = 'active'
           GROUP BY ps.project_id`
        ).bind(userId),
        env.DB.prepare(
          `SELECT p.user_id AS owner_id, u.username AS owner_username, ps.role AS share_role,
                  p.id, p.name, p.color, p.is_favorite, p.is_inbox, p.view_mode, p.board_layout, p.sort_order, p.created_at, p.updated_at
           FROM project_shares ps
           INNER JOIN user_projects p
             ON p.user_id = ps.project_owner_id AND p.id = ps.project_id
           INNER JOIN users u
             ON u.id = ps.project_owner_id
           WHERE ps.shared_with_user_id = ? AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'`
        ).bind(userId),
        env.DB.prepare(
          `SELECT s.user_id AS project_owner_id, s.id, s.project_id, s.name, s.sort_order, s.collapsed, s.created_at, s.updated_at
           FROM project_shares ps
           INNER JOIN user_projects p
             ON p.user_id = ps.project_owner_id AND p.id = ps.project_id
           INNER JOIN users u
             ON u.id = ps.project_owner_id
           INNER JOIN user_sections s
             ON s.user_id = ps.project_owner_id AND s.project_id = ps.project_id
           WHERE ps.shared_with_user_id = ? AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active' AND s.deleted_at IS NULL`
        ).bind(userId),
        env.DB.prepare(
          `SELECT t.user_id AS project_owner_id, t.id, t.title, t.description, t.project_id, t.section_id, t.parent_id,
                  t.priority, t.due_date, t.due_time, t.recurrence_json, t.label_ids_json,
                  t.is_completed, t.completed_at, t.sort_order, t.kanban_status, t.estimated_minutes, t.created_at, t.updated_at
           FROM project_shares ps
           INNER JOIN user_projects p
             ON p.user_id = ps.project_owner_id AND p.id = ps.project_id
           INNER JOIN users u
             ON u.id = ps.project_owner_id
           INNER JOIN user_tasks t
             ON t.user_id = ps.project_owner_id AND t.project_id = ps.project_id
           WHERE ps.shared_with_user_id = ? AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active' AND t.deleted_at IS NULL`
        ).bind(userId),
      ]);

    const sharedCounts: Record<string, number> = {};
    for (const r of (sharedCountsRes.results ?? []) as Array<{ project_id: string; cnt: number }>) {
      sharedCounts[r.project_id] = r.cnt;
    }

    const sharedProjects = (
      (sharedProjRes.results ?? []) as Array<
        DbProjectRow & { owner_id: string; owner_username: string; share_role: ShareRole }
      >
    ).map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      isFavorite: Boolean(r.is_favorite),
      isInbox: false,
      viewMode: r.board_layout === 'workflow' ? 'workflow' : r.view_mode,
      order: r.sort_order,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deletedAt: null,
      ownerId: r.owner_id,
      ownerUsername: r.owner_username,
      shareRole: r.share_role,
    }));

    const sharedSections = (
      (sharedSecRes.results ?? []) as Array<DbSectionRow & { project_owner_id: string }>
    ).map((r) => ({
      id: r.id,
      projectId: r.project_id,
      projectOwnerId: r.project_owner_id,
      name: r.name,
      order: r.sort_order,
      collapsed: Boolean(r.collapsed),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deletedAt: null,
    }));

    const sharedTasks = (
      (sharedTaskRes.results ?? []) as Array<DbTaskRow & { project_owner_id: string }>
    ).map((r) => {
      let recurrence = null;
      if (r.recurrence_json) {
        try {
          recurrence = JSON.parse(r.recurrence_json);
        } catch {
          recurrence = null;
        }
      }
      return {
        id: r.id,
        title: r.title,
        description: r.description,
        projectId: r.project_id,
        projectOwnerId: r.project_owner_id,
        sectionId: r.section_id,
        parentId: r.parent_id,
        priority: r.priority,
        dueDate: r.due_date,
        dueTime: r.due_time,
        recurrence,
        labelIds: [] as string[],
        isCompleted: Boolean(r.is_completed),
        completedAt: r.completed_at,
        order: r.sort_order,
        kanbanStatus: r.kanban_status ?? null,
        estimatedMinutes: r.estimated_minutes ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deletedAt: null,
      };
    });

    const projects = ((projRes.results ?? []) as unknown as DbProjectRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      isFavorite: Boolean(r.is_favorite),
      isInbox: Boolean(r.is_inbox),
      viewMode: r.board_layout === 'workflow' ? 'workflow' : r.view_mode,
      order: r.sort_order,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    }));

    const sections = ((secRes.results ?? []) as unknown as DbSectionRow[]).map((r) => ({
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      order: r.sort_order,
      collapsed: Boolean(r.collapsed),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    }));

    const tasks = ((taskRes.results ?? []) as unknown as DbTaskRow[]).map((r) => {
      let recurrence = null;
      if (r.recurrence_json) {
        try {
          recurrence = JSON.parse(r.recurrence_json);
        } catch {
          recurrence = null;
        }
      }
      let labelIds: string[] = [];
      try {
        const parsed = JSON.parse(r.label_ids_json);
        if (Array.isArray(parsed)) labelIds = parsed;
      } catch {
        labelIds = [];
      }
      return {
        id: r.id,
        title: r.title,
        description: r.description,
        projectId: r.project_id,
        sectionId: r.section_id,
        parentId: r.parent_id,
        priority: r.priority,
        dueDate: r.due_date,
        dueTime: r.due_time,
        recurrence,
        labelIds,
        isCompleted: Boolean(r.is_completed),
        completedAt: r.completed_at,
        order: r.sort_order,
        kanbanStatus: r.kanban_status ?? null,
        estimatedMinutes: r.estimated_minutes ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deletedAt: r.deleted_at,
      };
    });

    const labels = ((lblRes.results ?? []) as unknown as DbLabelRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      isFavorite: Boolean(r.is_favorite),
      order: r.sort_order,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    }));

    const filters = ((fltRes.results ?? []) as unknown as DbFilterRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      query: r.query,
      color: r.color,
      isFavorite: Boolean(r.is_favorite),
      order: r.sort_order,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    }));

    return withRefreshedCookie(
      jsonResponse({
        full: isFull,
        cursor,
        projects,
        sections,
        tasks,
        labels,
        filters,
        sharedCounts,
        shared: {
          projects: sharedProjects,
          sections: sharedSections,
          tasks: sharedTasks,
        },
      }),
      auth.refreshedCookie
    );
  }

  if (pathname === '/api/sync/push' && request.method === 'POST') {
    const bodyRes = await readJsonBody<{ items?: unknown }>(request, SYNC_BODY_MAX_BYTES);
    if (!bodyRes.ok) return bodyRes.response;

    if (!Array.isArray(bodyRes.data.items)) {
      return jsonResponse({ error: 'Campo items non valido.' }, { status: 400 });
    }
    if (bodyRes.data.items.length > MAX_PUSH_ITEMS) {
      return jsonResponse({ error: `Massimo ${MAX_PUSH_ITEMS} elementi per richiesta.` }, { status: 400 });
    }

    if (bodyRes.data.items.length === 0) {
      await env.DB.prepare(`INSERT OR IGNORE INTO user_sync_state (user_id, current_seq) VALUES (?, 0)`)
        .bind(userId)
        .run();
      const state = await env.DB.prepare(
        `SELECT current_seq FROM user_sync_state WHERE user_id = ? LIMIT 1`
      )
        .bind(userId)
        .first<{ current_seq: number }>();
      return withRefreshedCookie(
        jsonResponse({ cursor: state?.current_seq ?? 0, applied: 0, skipped: 0 }),
        auth.refreshedCookie
      );
    }

    const now = Date.now();
    const rawItems = bodyRes.data.items as SyncPushItem[];
    const seqByOwner = new Map<string, number>();

    const getSeqForOwner = async (ownerId: string): Promise<number> => {
      const cached = seqByOwner.get(ownerId);
      if (cached !== undefined) return cached;
      const next = await allocateNextSeq(env, ownerId);
      seqByOwner.set(ownerId, next);
      return next;
    };

    const verifyEditorAccess = async (ownerId: string, projectId: string): Promise<boolean> => {
      const row = await env.DB.prepare(
        `SELECT ps.role
         FROM project_shares ps
         INNER JOIN user_projects p
           ON p.user_id = ps.project_owner_id AND p.id = ps.project_id
         INNER JOIN users u
           ON u.id = ps.project_owner_id
         WHERE ps.project_owner_id = ? AND ps.project_id = ? AND ps.shared_with_user_id = ?
           AND ps.role = 'editor' AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'
         LIMIT 1`
      )
        .bind(ownerId, projectId, userId)
        .first<{ role: ShareRole }>();
      return Boolean(row);
    };

    const statements: D1PreparedStatement[] = [];

    for (const rawItem of rawItems) {
      const targetOwnerId =
        typeof rawItem?.projectOwnerId === 'string' && rawItem.projectOwnerId.trim()
          ? rawItem.projectOwnerId.trim()
          : userId;

      if (targetOwnerId !== userId) {
        if (rawItem.entityType !== 'task' && rawItem.entityType !== 'section') {
          return withRefreshedCookie(
            jsonResponse({ error: 'Non autorizzato a modificare questa risorsa condivisa.' }, { status: 403 }),
            auth.refreshedCookie
          );
        }

        const itemId = validateId(rawItem.id);
        if (!itemId) {
          return jsonResponse({ error: 'Uno o più elementi di sincronizzazione non sono validi.' }, { status: 400 });
        }

        const table = rawItem.entityType === 'task' ? 'user_tasks' : 'user_sections';
        const existingRow = await env.DB.prepare(
          `SELECT project_id FROM ${table} WHERE user_id = ? AND id = ? LIMIT 1`
        )
          .bind(targetOwnerId, itemId)
          .first<{ project_id: string }>();

        const isDelete = rawItem.deletedAt !== undefined && rawItem.deletedAt !== null;
        if (isDelete) {
          if (existingRow) {
            const allowed = await verifyEditorAccess(targetOwnerId, existingRow.project_id);
            if (!allowed) {
              return withRefreshedCookie(
                jsonResponse({ error: 'Permessi insufficienti sul progetto condiviso.' }, { status: 403 }),
                auth.refreshedCookie
              );
            }
          } else {
            const anyEditor = await env.DB.prepare(
              `SELECT 1 FROM project_shares WHERE project_owner_id = ? AND shared_with_user_id = ? AND role = 'editor' LIMIT 1`
            )
              .bind(targetOwnerId, userId)
              .first();
            if (!anyEditor) {
              return withRefreshedCookie(
                jsonResponse({ error: 'Permessi insufficienti sul progetto condiviso.' }, { status: 403 }),
                auth.refreshedCookie
              );
            }
          }
        } else {
          const targetProjectId = isRecord(rawItem.data) ? validateId(rawItem.data.projectId) : null;
          if (!targetProjectId) {
            return jsonResponse({ error: 'Progetto non valido nell’elemento condiviso.' }, { status: 400 });
          }
          const allowed = await verifyEditorAccess(targetOwnerId, targetProjectId);
          if (!allowed) {
            return withRefreshedCookie(
              jsonResponse({ error: 'Permessi insufficienti sul progetto condiviso.' }, { status: 403 }),
              auth.refreshedCookie
            );
          }
          if (existingRow && existingRow.project_id !== targetProjectId) {
            const canLeaveOld = await verifyEditorAccess(targetOwnerId, existingRow.project_id);
            if (!canLeaveOld) {
              return withRefreshedCookie(
                jsonResponse({ error: 'Non autorizzato a spostare questo elemento.' }, { status: 403 }),
                auth.refreshedCookie
              );
            }
          }
        }
      }

      const seq = await getSeqForOwner(targetOwnerId);
      const stmt = buildUpsertStatement(env, targetOwnerId, seq, rawItem, now, true);
      if (!stmt) {
        return jsonResponse({ error: 'Uno o più elementi di sincronizzazione non sono validi.' }, { status: 400 });
      }
      statements.push(stmt);

      // If owner deletes a project, clean up its shares, invites, and public links
      if (
        targetOwnerId === userId &&
        rawItem.entityType === 'project' &&
        rawItem.deletedAt !== undefined &&
        rawItem.deletedAt !== null &&
        rawItem.id !== 'inbox'
      ) {
        statements.push(
          env.DB.prepare(`DELETE FROM project_shares WHERE project_owner_id = ? AND project_id = ?`).bind(
            userId,
            rawItem.id
          ),
          env.DB.prepare(`DELETE FROM project_invites WHERE project_owner_id = ? AND project_id = ?`).bind(
            userId,
            rawItem.id
          ),
          env.DB.prepare(`DELETE FROM project_public_links WHERE project_owner_id = ? AND project_id = ?`).bind(
            userId,
            rawItem.id
          )
        );
      }
    }

    const results = await env.DB.batch(statements);
    let applied = 0;
    let skipped = 0;
    for (const r of results) {
      if ((r.meta?.changes ?? 0) > 0) {
        applied += 1;
      } else {
        skipped += 1;
      }
    }

    let personalCursor = seqByOwner.get(userId);
    if (personalCursor === undefined) {
      const state = await env.DB.prepare(
        `SELECT current_seq FROM user_sync_state WHERE user_id = ? LIMIT 1`
      )
        .bind(userId)
        .first<{ current_seq: number }>();
      personalCursor = state?.current_seq ?? 0;
    }

    return withRefreshedCookie(
      jsonResponse({ cursor: personalCursor, applied, skipped }),
      auth.refreshedCookie
    );
  }

  if (pathname === '/api/sync/replace' && request.method === 'POST') {
    const bodyRes = await readJsonBody<{ items?: unknown }>(request, SYNC_BODY_MAX_BYTES);
    if (!bodyRes.ok) return bodyRes.response;

    if (!Array.isArray(bodyRes.data.items)) {
      return jsonResponse({ error: 'Campo items non valido.' }, { status: 400 });
    }
    if (bodyRes.data.items.length > MAX_REPLACE_ITEMS) {
      return jsonResponse(
        { error: `Massimo ${MAX_REPLACE_ITEMS} elementi per ripristino completo.` },
        { status: 400 }
      );
    }

    const now = Date.now();
    const seq = await allocateNextSeq(env, userId);

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `UPDATE user_projects SET deleted_at = ?, updated_at = ?, sync_seq = ?
         WHERE user_id = ? AND id != 'inbox' AND deleted_at IS NULL`
      ).bind(now, now, seq, userId),
      env.DB.prepare(
        `UPDATE user_sections SET deleted_at = ?, updated_at = ?, sync_seq = ?
         WHERE user_id = ? AND deleted_at IS NULL`
      ).bind(now, now, seq, userId),
      env.DB.prepare(
        `UPDATE user_tasks SET deleted_at = ?, updated_at = ?, sync_seq = ?
         WHERE user_id = ? AND deleted_at IS NULL`
      ).bind(now, now, seq, userId),
      env.DB.prepare(
        `UPDATE user_labels SET deleted_at = ?, updated_at = ?, sync_seq = ?
         WHERE user_id = ? AND deleted_at IS NULL`
      ).bind(now, now, seq, userId),
      env.DB.prepare(
        `UPDATE user_filters SET deleted_at = ?, updated_at = ?, sync_seq = ?
         WHERE user_id = ? AND deleted_at IS NULL`
      ).bind(now, now, seq, userId),
    ];

    for (const rawItem of bodyRes.data.items as SyncPushItem[]) {
      const stmt = buildUpsertStatement(env, userId, seq, rawItem, now, false);
      if (!stmt) {
        return jsonResponse({ error: 'Uno o più elementi del backup non sono validi.' }, { status: 400 });
      }
      statements.push(stmt);
    }

    await env.DB.batch(statements);

    return withRefreshedCookie(
      jsonResponse({ cursor: seq, replaced: bodyRes.data.items.length }),
      auth.refreshedCookie
    );
  }

  return null;
}
