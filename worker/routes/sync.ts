import type { D1PreparedStatement, ExecutionContext } from '@cloudflare/workers-types';
import {
  authenticateRequest,
  jsonResponse,
  readJsonBody,
  withRefreshedCookie,
} from '../security.ts';
import type { Env, ShareRole, SyncEntityType, SyncPushItem } from '../types.ts';
import { broadcastSyncPush, broadcastSyncRequired } from './realtime.ts';

const SYNC_BODY_MAX_BYTES = 2 * 1024 * 1024;
const MAX_PUSH_ITEMS = 500;
const MAX_REPLACE_ITEMS = 2500;
const ENTITY_ID_REGEX = /^[a-zA-Z0-9._:-]{1,128}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HHMM_REGEX = /^\d{2}:\d{2}$/;
const VALID_ENTITY_TYPES = new Set<SyncEntityType>([
  'project',
  'section',
  'task',
  'label',
  'filter',
  'folder',
  'habit',
  'habit_checkin',
  'pomodoro',
]);

interface DbProjectRow {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  is_favorite: number;
  is_inbox: number;
  view_mode: 'list' | 'board';
  board_layout: string | null;
  folder_id: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface DbFolderRow {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  collapsed: number;
  sort_order: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface DbHabitRow {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  frequency_json: string;
  goal_type: 'binary' | 'quantitative';
  target_value: number;
  step_value: number;
  unit: string;
  auto_log: number;
  reminders_json: string;
  time_of_day: 'morning' | 'afternoon' | 'evening' | 'anytime';
  pomodoro_minutes: number | null;
  archived: number;
  sort_order: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface DbHabitCheckInRow {
  id: string;
  habit_id: string;
  date: string;
  value: number;
  completed: number;
  note: string;
  focus_minutes: number;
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
  created_by_user_id: string | null;
  created_by_username: string | null;
  assigned_to_user_id: string | null;
  assigned_to_username: string | null;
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

interface DbPomodoroRow {
  phase: 'focus' | 'shortBreak' | 'longBreak';
  seconds_left: number;
  end_time_ms: number | null;
  is_running: number;
  task_id: string | null;
  habit_id: string | null;
  completed_pomodoros: number;
  session_minutes: number;
  durations_json: string;
  controller_client_id: string | null;
  updated_at: number;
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
  useLww: boolean,
  actor: { id: string; username: string }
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
    if (entityType === 'pomodoro') {
      return null;
    }
    const tableMap: Record<Exclude<SyncEntityType, 'pomodoro'>, string> = {
      project: 'user_projects',
      section: 'user_sections',
      task: 'user_tasks',
      label: 'user_labels',
      filter: 'user_filters',
      folder: 'user_folders',
      habit: 'user_habits',
      habit_checkin: 'user_habit_checkins',
    };
    const table = tableMap[entityType as Exclude<SyncEntityType, 'pomodoro'>];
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
      const emoji =
        data.emoji === null || data.emoji === undefined
          ? null
          : validateString(data.emoji, 1, 16);
      const folderIdRes = validateNullableId(data.folderId);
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
      if (!name || !color || !folderIdRes.ok || !rawViewMode || order === null || createdAt === null) return null;
      const dbViewMode = rawViewMode === 'list' ? 'list' : 'board';
      const boardLayout = rawViewMode === 'workflow' ? 'workflow' : rawViewMode === 'board' ? 'board' : null;
      const isInbox = id === 'inbox' ? 1 : data.isInbox ? 1 : 0;
      const isFavorite = data.isFavorite ? 1 : 0;

      return env.DB.prepare(
        `INSERT INTO user_projects (
           user_id, id, name, color, emoji, is_favorite, is_inbox, view_mode, board_layout, folder_id, sort_order, created_at, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, id) DO UPDATE SET
           name = excluded.name,
           color = excluded.color,
           emoji = excluded.emoji,
           is_favorite = excluded.is_favorite,
           is_inbox = excluded.is_inbox,
           view_mode = excluded.view_mode,
           board_layout = excluded.board_layout,
           folder_id = excluded.folder_id,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq,
           deleted_at = NULL
         ${useLww ? `${lwwClause}user_projects.updated_at` : ''}`
      ).bind(
        userId,
        id,
        name,
        color,
        emoji,
        isFavorite,
        isInbox,
        dbViewMode,
        boardLayout,
        folderIdRes.value,
        order,
        createdAt,
        updatedAt,
        seq
      );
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

      const assignedToUserIdRes = validateNullableId(data.assignedToUserId);
      if (!assignedToUserIdRes.ok) return null;
      const assignedToUsername =
        assignedToUserIdRes.value === null
          ? null
          : data.assignedToUsername === null || data.assignedToUsername === undefined
            ? null
            : validateString(data.assignedToUsername, 1, 64);

      const createdByUserId = useLww
        ? actor.id
        : (validateNullableId(data.createdByUserId).ok
            ? (validateNullableId(data.createdByUserId) as { ok: true; value: string | null }).value
            : null);
      const createdByUsername = useLww
        ? actor.username
        : (typeof data.createdByUsername === 'string' && data.createdByUsername.trim()
            ? data.createdByUsername.trim().slice(0, 64)
            : null);

      return env.DB.prepare(
        `INSERT INTO user_tasks (
           user_id, id, title, description, project_id, section_id, parent_id, priority,
           due_date, due_time, recurrence_json, label_ids_json, is_completed, completed_at,
           sort_order, kanban_status, estimated_minutes,
           created_by_user_id, created_by_username, assigned_to_user_id, assigned_to_username,
           created_at, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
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
           created_by_user_id = COALESCE(user_tasks.created_by_user_id, excluded.created_by_user_id),
           created_by_username = COALESCE(user_tasks.created_by_username, excluded.created_by_username),
           assigned_to_user_id = excluded.assigned_to_user_id,
           assigned_to_username = excluded.assigned_to_username,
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
        createdByUserId,
        createdByUsername,
        assignedToUserIdRes.value,
        assignedToUsername,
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

    case 'folder': {
      const name = validateString(data.name, 1, 150);
      const color = validateString(data.color ?? '#246FE0', 1, 32);
      const emoji =
        data.emoji === null || data.emoji === undefined
          ? null
          : validateString(data.emoji, 1, 16);
      const order = validateNumber(data.order, 0);
      const createdAt = clampTimestamp(data.createdAt ?? updatedAt, now);
      if (!name || !color || order === null || createdAt === null) return null;
      const collapsed = data.collapsed ? 1 : 0;

      return env.DB.prepare(
        `INSERT INTO user_folders (
           user_id, id, name, color, emoji, collapsed, sort_order, created_at, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, id) DO UPDATE SET
           name = excluded.name,
           color = excluded.color,
           emoji = excluded.emoji,
           collapsed = excluded.collapsed,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq,
           deleted_at = NULL
         ${useLww ? `${lwwClause}user_folders.updated_at` : ''}`
      ).bind(userId, id, name, color, emoji, collapsed, order, createdAt, updatedAt, seq);
    }

    case 'habit': {
      const name = validateString(data.name, 1, 200);
      const description = validateRawString(data.description ?? '', 2000);
      const icon = validateString(data.icon ?? '✨', 1, 16);
      const color = validateString(data.color ?? '#DC4C3E', 1, 32);
      const goalType = data.goalType === 'quantitative' ? 'quantitative' : data.goalType === 'binary' ? 'binary' : null;
      const targetValue = validateNumber(data.targetValue, 1);
      const stepValue = validateNumber(data.stepValue, 1);
      const unit = validateRawString(data.unit ?? '', 40);
      const timeOfDay =
        data.timeOfDay === 'morning' ||
        data.timeOfDay === 'afternoon' ||
        data.timeOfDay === 'evening' ||
        data.timeOfDay === 'anytime'
          ? data.timeOfDay
          : 'anytime';
      const order = validateNumber(data.order, 0);
      const createdAt = clampTimestamp(data.createdAt ?? updatedAt, now);
      if (
        !name ||
        description === null ||
        !icon ||
        !color ||
        !goalType ||
        targetValue === null ||
        stepValue === null ||
        unit === null ||
        order === null ||
        createdAt === null ||
        !isRecord(data.frequency)
      ) {
        return null;
      }

      const reminders = Array.isArray(data.reminders)
        ? data.reminders.filter((r): r is string => typeof r === 'string' && TIME_HHMM_REGEX.test(r)).slice(0, 10)
        : [];
      const pomodoroMinutes =
        data.pomodoroMinutes === null || data.pomodoroMinutes === undefined
          ? null
          : typeof data.pomodoroMinutes === 'number' &&
              Number.isInteger(data.pomodoroMinutes) &&
              data.pomodoroMinutes >= 1 &&
              data.pomodoroMinutes <= 180
            ? data.pomodoroMinutes
            : null;
      const autoLog = data.autoLog ? 1 : 0;
      const archived = data.archived ? 1 : 0;

      return env.DB.prepare(
        `INSERT INTO user_habits (
           user_id, id, name, description, icon, color, frequency_json, goal_type, target_value, step_value,
           unit, auto_log, reminders_json, time_of_day, pomodoro_minutes, archived, sort_order, created_at, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           icon = excluded.icon,
           color = excluded.color,
           frequency_json = excluded.frequency_json,
           goal_type = excluded.goal_type,
           target_value = excluded.target_value,
           step_value = excluded.step_value,
           unit = excluded.unit,
           auto_log = excluded.auto_log,
           reminders_json = excluded.reminders_json,
           time_of_day = excluded.time_of_day,
           pomodoro_minutes = excluded.pomodoro_minutes,
           archived = excluded.archived,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq,
           deleted_at = NULL
         ${useLww ? `${lwwClause}user_habits.updated_at` : ''}`
      ).bind(
        userId,
        id,
        name,
        description,
        icon,
        color,
        JSON.stringify(data.frequency),
        goalType,
        Math.max(1, Math.floor(targetValue)),
        Math.max(1, Math.floor(stepValue)),
        unit,
        autoLog,
        JSON.stringify(reminders),
        timeOfDay,
        pomodoroMinutes,
        archived,
        order,
        createdAt,
        updatedAt,
        seq
      );
    }

    case 'habit_checkin': {
      const habitId = validateId(data.habitId);
      const date = typeof data.date === 'string' && ISO_DATE_REGEX.test(data.date) ? data.date : null;
      const value = validateNumber(data.value, 0);
      const note = validateRawString(data.note ?? '', 5000);
      const focusMinutes = validateNumber(data.focusMinutes, 0);
      if (!habitId || !date || value === null || note === null || focusMinutes === null) return null;
      const completed = data.completed ? 1 : 0;

      return env.DB.prepare(
        `INSERT INTO user_habit_checkins (
           user_id, id, habit_id, date, value, completed, note, focus_minutes, updated_at, sync_seq, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id, id) DO UPDATE SET
           habit_id = excluded.habit_id,
           date = excluded.date,
           value = excluded.value,
           completed = excluded.completed,
           note = excluded.note,
           focus_minutes = excluded.focus_minutes,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq,
           deleted_at = NULL
         ${useLww ? `${lwwClause}user_habit_checkins.updated_at` : ''}`
      ).bind(
        userId,
        id,
        habitId,
        date,
        Math.max(0, Math.floor(value)),
        completed,
        note,
        Math.max(0, Math.floor(focusMinutes)),
        updatedAt,
        seq
      );
    }

    case 'pomodoro': {
      if (id !== 'default') return null;
      const phase =
        data.phase === 'focus' || data.phase === 'shortBreak' || data.phase === 'longBreak'
          ? data.phase
          : null;
      const secondsLeft =
        typeof data.secondsLeft === 'number' &&
        Number.isFinite(data.secondsLeft) &&
        data.secondsLeft >= 0 &&
        data.secondsLeft <= 180 * 60
          ? Math.floor(data.secondsLeft)
          : null;
      const endTimeMs =
        data.endTimeMs === null || data.endTimeMs === undefined
          ? null
          : typeof data.endTimeMs === 'number' &&
              Number.isFinite(data.endTimeMs) &&
              data.endTimeMs >= 0 &&
              data.endTimeMs <= now + 24 * 60 * 60 * 1000
            ? Math.floor(data.endTimeMs)
            : undefined;
      const taskIdRes = validateNullableId(data.taskId);
      const habitIdRes = validateNullableId(data.habitId);
      const completedPomodoros =
        typeof data.completedPomodoros === 'number' &&
        Number.isFinite(data.completedPomodoros) &&
        data.completedPomodoros >= 0 &&
        data.completedPomodoros <= 1_000_000
          ? Math.floor(data.completedPomodoros)
          : null;
      const sessionMinutes =
        typeof data.sessionMinutes === 'number' &&
        Number.isFinite(data.sessionMinutes) &&
        data.sessionMinutes >= 1 &&
        data.sessionMinutes <= 180
          ? Math.floor(data.sessionMinutes)
          : null;
      if (
        !phase ||
        secondsLeft === null ||
        endTimeMs === undefined ||
        !taskIdRes.ok ||
        !habitIdRes.ok ||
        completedPomodoros === null ||
        sessionMinutes === null ||
        !isRecord(data.durations)
      ) {
        return null;
      }

      const rawFocus = Number(data.durations.focus);
      const rawShort = Number(data.durations.shortBreak);
      const rawLong = Number(data.durations.longBreak);
      if (
        !Number.isFinite(rawFocus) ||
        !Number.isFinite(rawShort) ||
        !Number.isFinite(rawLong)
      ) {
        return null;
      }
      const durations = {
        focus: Math.min(180, Math.max(1, Math.round(rawFocus))),
        shortBreak: Math.min(180, Math.max(1, Math.round(rawShort))),
        longBreak: Math.min(180, Math.max(1, Math.round(rawLong))),
      };
      const isRunning = data.isRunning ? 1 : 0;
      const controllerClientId =
        typeof data.controllerClientId === 'string' && data.controllerClientId.trim()
          ? data.controllerClientId.trim().slice(0, 64)
          : null;

      return env.DB.prepare(
        `INSERT INTO user_pomodoro (
           user_id, phase, seconds_left, end_time_ms, is_running, task_id, habit_id,
           completed_pomodoros, session_minutes, durations_json, controller_client_id,
           updated_at, sync_seq
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           phase = excluded.phase,
           seconds_left = excluded.seconds_left,
           end_time_ms = excluded.end_time_ms,
           is_running = excluded.is_running,
           task_id = excluded.task_id,
           habit_id = excluded.habit_id,
           completed_pomodoros = excluded.completed_pomodoros,
           session_minutes = excluded.session_minutes,
           durations_json = excluded.durations_json,
           controller_client_id = excluded.controller_client_id,
           updated_at = excluded.updated_at,
           sync_seq = excluded.sync_seq
         ${useLww ? `${lwwClause}user_pomodoro.updated_at` : ''}`
      ).bind(
        userId,
        phase,
        secondsLeft,
        endTimeMs,
        isRunning,
        taskIdRes.value,
        habitIdRes.value,
        completedPomodoros,
        sessionMinutes,
        JSON.stringify(durations),
        controllerClientId,
        updatedAt,
        seq
      );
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
  pathname: string,
  ctx?: ExecutionContext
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

    const [
      projRes,
      secRes,
      taskRes,
      lblRes,
      fltRes,
      folderRes,
      habitRes,
      checkInRes,
      pomodoroRes,
      sharedCountsRes,
      sharedFolderCountsRes,
      sharedFoldersRes,
      sharedProjRes,
      folderSharedProjRes,
      sharedSecRes,
      folderSharedSecRes,
      sharedTaskRes,
      folderSharedTaskRes,
      memberProjectSharesRes,
      memberFolderSharesRes,
    ] = await env.DB.batch([
      env.DB.prepare(
        `SELECT id, name, color, emoji, is_favorite, is_inbox, view_mode, board_layout, folder_id, sort_order, created_at, updated_at, deleted_at
         FROM user_projects WHERE user_id = ? AND ${filterClause}`
      ).bind(...bindParams),
      env.DB.prepare(
        `SELECT id, project_id, name, sort_order, collapsed, created_at, updated_at, deleted_at
         FROM user_sections WHERE user_id = ? AND ${filterClause}`
      ).bind(...bindParams),
      env.DB.prepare(
        `SELECT id, title, description, project_id, section_id, parent_id, priority, due_date, due_time,
                recurrence_json, label_ids_json, is_completed, completed_at, sort_order, kanban_status, estimated_minutes,
                created_by_user_id, created_by_username, assigned_to_user_id, assigned_to_username,
                created_at, updated_at, deleted_at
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
        `SELECT id, name, color, emoji, collapsed, sort_order, created_at, updated_at, deleted_at
         FROM user_folders WHERE user_id = ? AND ${filterClause}`
      ).bind(...bindParams),
      env.DB.prepare(
        `SELECT id, name, description, icon, color, frequency_json, goal_type, target_value, step_value,
                unit, auto_log, reminders_json, time_of_day, pomodoro_minutes, archived, sort_order, created_at, updated_at, deleted_at
         FROM user_habits WHERE user_id = ? AND ${filterClause}`
      ).bind(...bindParams),
      env.DB.prepare(
        `SELECT id, habit_id, date, value, completed, note, focus_minutes, updated_at, deleted_at
         FROM user_habit_checkins WHERE user_id = ? AND ${filterClause}`
      ).bind(...bindParams),
      env.DB.prepare(
        `SELECT phase, seconds_left, end_time_ms, is_running, task_id, habit_id,
                completed_pomodoros, session_minutes, durations_json, controller_client_id, updated_at
         FROM user_pomodoro WHERE user_id = ? ${isFull ? '' : 'AND sync_seq > ?'} LIMIT 1`
      ).bind(...bindParams),
      env.DB.prepare(
        `SELECT ps.project_id, COUNT(*) AS cnt
         FROM project_shares ps
         INNER JOIN users u ON u.id = ps.shared_with_user_id
         WHERE ps.project_owner_id = ? AND u.status = 'active'
         GROUP BY ps.project_id`
      ).bind(userId),
      env.DB.prepare(
        `SELECT fs.folder_id, COUNT(*) AS cnt
         FROM folder_shares fs
         INNER JOIN users u ON u.id = fs.shared_with_user_id
         WHERE fs.folder_owner_id = ? AND u.status = 'active'
         GROUP BY fs.folder_id`
      ).bind(userId),
      env.DB.prepare(
        `SELECT f.user_id AS owner_id, u.username AS owner_username, fs.role AS share_role,
                f.id, f.name, f.color, f.emoji, f.collapsed, f.sort_order, f.created_at, f.updated_at
         FROM folder_shares fs
         INNER JOIN user_folders f
           ON f.user_id = fs.folder_owner_id AND f.id = fs.folder_id
         INNER JOIN users u
           ON u.id = fs.folder_owner_id
         WHERE fs.shared_with_user_id = ? AND f.deleted_at IS NULL AND u.status = 'active'`
      ).bind(userId),
      env.DB.prepare(
        `SELECT p.user_id AS owner_id, u.username AS owner_username, ps.role AS share_role,
                p.id, p.name, p.color, p.emoji, p.folder_id, p.is_favorite, p.is_inbox, p.view_mode, p.board_layout, p.sort_order, p.created_at, p.updated_at
         FROM project_shares ps
         INNER JOIN user_projects p
           ON p.user_id = ps.project_owner_id AND p.id = ps.project_id
         INNER JOIN users u
           ON u.id = ps.project_owner_id
         WHERE ps.shared_with_user_id = ? AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'`
      ).bind(userId),
      env.DB.prepare(
        `SELECT p.user_id AS owner_id, u.username AS owner_username, fs.role AS share_role,
                p.id, p.name, p.color, p.emoji, p.folder_id, p.is_favorite, p.is_inbox, p.view_mode, p.board_layout, p.sort_order, p.created_at, p.updated_at
         FROM folder_shares fs
         INNER JOIN user_folders f
           ON f.user_id = fs.folder_owner_id AND f.id = fs.folder_id
         INNER JOIN user_projects p
           ON p.user_id = fs.folder_owner_id AND p.folder_id = fs.folder_id
         INNER JOIN users u
           ON u.id = fs.folder_owner_id
         WHERE fs.shared_with_user_id = ? AND f.deleted_at IS NULL AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'`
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
        `SELECT s.user_id AS project_owner_id, s.id, s.project_id, s.name, s.sort_order, s.collapsed, s.created_at, s.updated_at
         FROM folder_shares fs
         INNER JOIN user_folders f
           ON f.user_id = fs.folder_owner_id AND f.id = fs.folder_id
         INNER JOIN user_projects p
           ON p.user_id = fs.folder_owner_id AND p.folder_id = fs.folder_id
         INNER JOIN users u
           ON u.id = fs.folder_owner_id
         INNER JOIN user_sections s
           ON s.user_id = fs.folder_owner_id AND s.project_id = p.id
         WHERE fs.shared_with_user_id = ? AND f.deleted_at IS NULL AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active' AND s.deleted_at IS NULL`
      ).bind(userId),
      env.DB.prepare(
        `SELECT t.user_id AS project_owner_id, t.id, t.title, t.description, t.project_id, t.section_id, t.parent_id,
                t.priority, t.due_date, t.due_time, t.recurrence_json, t.label_ids_json,
                t.is_completed, t.completed_at, t.sort_order, t.kanban_status, t.estimated_minutes,
                t.created_by_user_id, t.created_by_username, t.assigned_to_user_id, t.assigned_to_username,
                t.created_at, t.updated_at
         FROM project_shares ps
         INNER JOIN user_projects p
           ON p.user_id = ps.project_owner_id AND p.id = ps.project_id
         INNER JOIN users u
           ON u.id = ps.project_owner_id
         INNER JOIN user_tasks t
           ON t.user_id = ps.project_owner_id AND t.project_id = ps.project_id
         WHERE ps.shared_with_user_id = ? AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active' AND t.deleted_at IS NULL`
      ).bind(userId),
      env.DB.prepare(
        `SELECT t.user_id AS project_owner_id, t.id, t.title, t.description, t.project_id, t.section_id, t.parent_id,
                t.priority, t.due_date, t.due_time, t.recurrence_json, t.label_ids_json,
                t.is_completed, t.completed_at, t.sort_order, t.kanban_status, t.estimated_minutes,
                t.created_by_user_id, t.created_by_username, t.assigned_to_user_id, t.assigned_to_username,
                t.created_at, t.updated_at
         FROM folder_shares fs
         INNER JOIN user_folders f
           ON f.user_id = fs.folder_owner_id AND f.id = fs.folder_id
         INNER JOIN user_projects p
           ON p.user_id = fs.folder_owner_id AND p.folder_id = fs.folder_id
         INNER JOIN users u
           ON u.id = fs.folder_owner_id
         INNER JOIN user_tasks t
           ON t.user_id = fs.folder_owner_id AND t.project_id = p.id
         WHERE fs.shared_with_user_id = ? AND f.deleted_at IS NULL AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active' AND t.deleted_at IS NULL`
      ).bind(userId),
      env.DB.prepare(
        `SELECT ps.project_owner_id, ps.project_id, u.id AS user_id, u.username, ps.role
         FROM project_shares ps
         INNER JOIN users u ON u.id = ps.shared_with_user_id
         WHERE u.status = 'active'
           AND (
             ps.project_owner_id = ?
             OR EXISTS (
               SELECT 1 FROM project_shares me
               WHERE me.project_owner_id = ps.project_owner_id
                 AND me.project_id = ps.project_id
                 AND me.shared_with_user_id = ?
             )
             OR EXISTS (
               SELECT 1 FROM user_projects p
               INNER JOIN folder_shares mef
                 ON mef.folder_owner_id = p.user_id AND mef.folder_id = p.folder_id
               WHERE p.user_id = ps.project_owner_id
                 AND p.id = ps.project_id
                 AND p.folder_id IS NOT NULL
                 AND p.deleted_at IS NULL
                 AND mef.shared_with_user_id = ?
             )
           )`
      ).bind(userId, userId, userId),
      env.DB.prepare(
        `SELECT fs.folder_owner_id AS project_owner_id, p.id AS project_id, u.id AS user_id, u.username, fs.role
         FROM folder_shares fs
         INNER JOIN user_folders f ON f.user_id = fs.folder_owner_id AND f.id = fs.folder_id
         INNER JOIN user_projects p ON p.user_id = fs.folder_owner_id AND p.folder_id = fs.folder_id
         INNER JOIN users u ON u.id = fs.shared_with_user_id
         WHERE f.deleted_at IS NULL AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'
           AND (
             fs.folder_owner_id = ?
             OR EXISTS (
               SELECT 1 FROM folder_shares mef
               WHERE mef.folder_owner_id = fs.folder_owner_id
                 AND mef.folder_id = fs.folder_id
                 AND mef.shared_with_user_id = ?
             )
             OR EXISTS (
               SELECT 1 FROM project_shares me
               WHERE me.project_owner_id = p.user_id
                 AND me.project_id = p.id
                 AND me.shared_with_user_id = ?
             )
           )`
      ).bind(userId, userId, userId),
    ]);

    const sharedCounts: Record<string, number> = {};
    for (const r of (sharedCountsRes.results ?? []) as Array<{ project_id: string; cnt: number }>) {
      sharedCounts[r.project_id] = r.cnt;
    }

    const sharedFolderCounts: Record<string, number> = {};
    for (const r of (sharedFolderCountsRes.results ?? []) as Array<{ folder_id: string; cnt: number }>) {
      sharedFolderCounts[r.folder_id] = r.cnt;
    }

    const sharedFolders = (
      (sharedFoldersRes.results ?? []) as Array<
        DbFolderRow & { owner_id: string; owner_username: string; share_role: ShareRole }
      >
    ).map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      emoji: r.emoji ?? null,
      collapsed: Boolean(r.collapsed),
      order: r.sort_order,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deletedAt: null,
      ownerId: r.owner_id,
      ownerUsername: r.owner_username,
      shareRole: r.share_role,
    }));

    const sharedFolderIdSet = new Set(sharedFolders.map((f) => `${f.ownerId}:${f.id}`));

    type RawSharedProj = DbProjectRow & { owner_id: string; owner_username: string; share_role: ShareRole };
    const sharedProjMap = new Map<string, ReturnType<typeof mapSharedProj>>();
    const mapSharedProj = (r: RawSharedProj) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      emoji: r.emoji ?? null,
      folderId:
        r.folder_id && sharedFolderIdSet.has(`${r.owner_id}:${r.folder_id}`)
          ? r.folder_id
          : null,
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
    });

    for (const r of [
      ...((sharedProjRes.results ?? []) as RawSharedProj[]),
      ...((folderSharedProjRes.results ?? []) as RawSharedProj[]),
    ]) {
      const mapped = mapSharedProj(r);
      const key = `${r.owner_id}:${r.id}`;
      const prev = sharedProjMap.get(key);
      if (!prev || (prev.shareRole === 'viewer' && mapped.shareRole === 'editor')) {
        sharedProjMap.set(key, mapped);
      }
    }
    const sharedProjects = Array.from(sharedProjMap.values());

    type RawSharedSec = DbSectionRow & { project_owner_id: string };
    const sharedSecMap = new Map<string, RawSharedSec>();
    for (const r of [
      ...((sharedSecRes.results ?? []) as RawSharedSec[]),
      ...((folderSharedSecRes.results ?? []) as RawSharedSec[]),
    ]) {
      sharedSecMap.set(`${r.project_owner_id}:${r.id}`, r);
    }

    const sharedSections = Array.from(sharedSecMap.values()).map((r) => ({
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

    type RawSharedTask = DbTaskRow & { project_owner_id: string };
    const sharedTaskMap = new Map<string, RawSharedTask>();
    for (const r of [
      ...((sharedTaskRes.results ?? []) as RawSharedTask[]),
      ...((folderSharedTaskRes.results ?? []) as RawSharedTask[]),
    ]) {
      sharedTaskMap.set(`${r.project_owner_id}:${r.id}`, r);
    }

    const sharedTasks = Array.from(sharedTaskMap.values()).map((r) => {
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
        createdByUserId: r.created_by_user_id ?? null,
        createdByUsername: r.created_by_username ?? null,
        assignedToUserId: r.assigned_to_user_id ?? null,
        assignedToUsername: r.assigned_to_username ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deletedAt: null,
      };
    });

    type ProjectMemberItem = { userId: string; username: string; role: 'owner' | ShareRole };
    const projectMembersByProject = new Map<string, Map<string, ProjectMemberItem>>();
    const ensureProjectMembersMap = (projectId: string, ownerId: string, ownerUsername: string) => {
      let map = projectMembersByProject.get(projectId);
      if (!map) {
        map = new Map<string, ProjectMemberItem>();
        map.set(ownerId, { userId: ownerId, username: ownerUsername, role: 'owner' });
        projectMembersByProject.set(projectId, map);
      }
      return map;
    };

    const ownerNameByProjectId = new Map<string, { ownerId: string; ownerUsername: string }>();
    for (const sp of sharedProjects) {
      ownerNameByProjectId.set(sp.id, { ownerId: sp.ownerId, ownerUsername: sp.ownerUsername });
      ensureProjectMembersMap(sp.id, sp.ownerId, sp.ownerUsername);
    }

    type RawMemberRow = {
      project_owner_id: string;
      project_id: string;
      user_id: string;
      username: string;
      role: ShareRole;
    };
    for (const r of [
      ...((memberProjectSharesRes.results ?? []) as RawMemberRow[]),
      ...((memberFolderSharesRes.results ?? []) as RawMemberRow[]),
    ]) {
      const ownerInfo =
        r.project_owner_id === userId
          ? { ownerId: userId, ownerUsername: auth.user.username }
          : ownerNameByProjectId.get(r.project_id);
      if (!ownerInfo || ownerInfo.ownerId !== r.project_owner_id) continue;
      const map = ensureProjectMembersMap(r.project_id, ownerInfo.ownerId, ownerInfo.ownerUsername);
      const prev = map.get(r.user_id);
      if (!prev || (prev.role === 'viewer' && r.role === 'editor')) {
        map.set(r.user_id, { userId: r.user_id, username: r.username, role: r.role });
      }
    }

    const projectMembers: Record<string, ProjectMemberItem[]> = {};
    for (const [projId, memberMap] of projectMembersByProject.entries()) {
      projectMembers[projId] = Array.from(memberMap.values());
    }

    const projects = ((projRes.results ?? []) as unknown as DbProjectRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      emoji: r.emoji ?? null,
      folderId: r.folder_id ?? null,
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
        createdByUserId: r.created_by_user_id ?? null,
        createdByUsername: r.created_by_username ?? null,
        assignedToUserId: r.assigned_to_user_id ?? null,
        assignedToUsername: r.assigned_to_username ?? null,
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

    const folders = ((folderRes.results ?? []) as unknown as DbFolderRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      emoji: r.emoji ?? null,
      collapsed: Boolean(r.collapsed),
      order: r.sort_order,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    }));

    const habits = ((habitRes.results ?? []) as unknown as DbHabitRow[]).map((r) => {
      let frequency = { type: 'specific_days', daysOfWeek: [1, 2, 3, 4, 5, 6, 0] };
      try {
        frequency = JSON.parse(r.frequency_json);
      } catch {
        // fallback
      }
      let reminders: string[] = [];
      try {
        const parsed = JSON.parse(r.reminders_json);
        if (Array.isArray(parsed)) reminders = parsed;
      } catch {
        reminders = [];
      }
      return {
        id: r.id,
        name: r.name,
        description: r.description,
        icon: r.icon,
        color: r.color,
        frequency,
        goalType: r.goal_type,
        targetValue: r.target_value,
        stepValue: r.step_value,
        unit: r.unit,
        autoLog: Boolean(r.auto_log),
        reminders,
        timeOfDay: r.time_of_day,
        pomodoroMinutes: r.pomodoro_minutes ?? null,
        archived: Boolean(r.archived),
        order: r.sort_order,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deletedAt: r.deleted_at,
      };
    });

    const habitCheckIns = ((checkInRes.results ?? []) as unknown as DbHabitCheckInRow[]).map((r) => ({
      id: r.id,
      habitId: r.habit_id,
      date: r.date,
      value: r.value,
      completed: Boolean(r.completed),
      note: r.note,
      focusMinutes: r.focus_minutes,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    }));

    const rawPomodoro = ((pomodoroRes.results ?? []) as unknown as DbPomodoroRow[])[0] ?? null;
    let pomodoro = null;
    if (rawPomodoro) {
      let durations = { focus: 25, shortBreak: 5, longBreak: 15 };
      try {
        const parsed = JSON.parse(rawPomodoro.durations_json) as Partial<typeof durations>;
        durations = {
          focus: typeof parsed.focus === 'number' ? parsed.focus : 25,
          shortBreak: typeof parsed.shortBreak === 'number' ? parsed.shortBreak : 5,
          longBreak: typeof parsed.longBreak === 'number' ? parsed.longBreak : 15,
        };
      } catch {
        // fallback defaults
      }
      pomodoro = {
        id: 'default' as const,
        phase: rawPomodoro.phase,
        secondsLeft: rawPomodoro.seconds_left,
        endTimeMs: rawPomodoro.end_time_ms,
        isRunning: Boolean(rawPomodoro.is_running),
        taskId: rawPomodoro.task_id,
        habitId: rawPomodoro.habit_id,
        completedPomodoros: rawPomodoro.completed_pomodoros,
        sessionMinutes: rawPomodoro.session_minutes,
        durations,
        controllerClientId: rawPomodoro.controller_client_id ?? null,
        updatedAt: rawPomodoro.updated_at,
      };
    }

    return withRefreshedCookie(
      jsonResponse({
        full: isFull,
        cursor,
        projects,
        sections,
        tasks,
        labels,
        filters,
        folders,
        habits,
        habitCheckIns,
        pomodoro,
        sharedCounts,
        sharedFolderCounts,
        projectMembers,
        shared: {
          projects: sharedProjects,
          sections: sharedSections,
          tasks: sharedTasks,
          folders: sharedFolders,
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
        `SELECT 1 AS ok
         FROM user_projects p
         INNER JOIN users u ON u.id = p.user_id
         WHERE p.user_id = ? AND p.id = ? AND p.deleted_at IS NULL AND p.is_inbox = 0 AND u.status = 'active'
           AND (
             EXISTS (
               SELECT 1 FROM project_shares ps
               WHERE ps.project_owner_id = p.user_id AND ps.project_id = p.id
                 AND ps.shared_with_user_id = ? AND ps.role = 'editor'
             )
             OR (
               p.folder_id IS NOT NULL AND EXISTS (
                 SELECT 1 FROM folder_shares fs
                 INNER JOIN user_folders f
                   ON f.user_id = fs.folder_owner_id AND f.id = fs.folder_id
                 WHERE fs.folder_owner_id = p.user_id AND fs.folder_id = p.folder_id
                   AND fs.shared_with_user_id = ? AND fs.role = 'editor' AND f.deleted_at IS NULL
               )
             )
           )
         LIMIT 1`
      )
        .bind(ownerId, projectId, userId, userId)
        .first<{ ok: number }>();
      return Boolean(row);
    };

    const statements: D1PreparedStatement[] = [];
    const broadcastItems: SyncPushItem[] = [];
    const affectedProjectRefs: Array<{ ownerId: string; projectId: string }> = [];
    const originClientId = request.headers.get('X-TaskFlow-Client-Id')?.trim().slice(0, 64) || undefined;

    for (const rawItem of rawItems) {
      const targetOwnerId =
        typeof rawItem?.projectOwnerId === 'string' && rawItem.projectOwnerId.trim()
          ? rawItem.projectOwnerId.trim()
          : userId;

      let existingProjectIdForItem: string | null = null;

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
        existingProjectIdForItem = existingRow?.project_id ?? null;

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
              `SELECT 1 FROM project_shares WHERE project_owner_id = ? AND shared_with_user_id = ? AND role = 'editor'
               UNION ALL
               SELECT 1 FROM folder_shares WHERE folder_owner_id = ? AND shared_with_user_id = ? AND role = 'editor'
               LIMIT 1`
            )
              .bind(targetOwnerId, userId, targetOwnerId, userId)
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
      const stmt = buildUpsertStatement(env, targetOwnerId, seq, rawItem, now, true, {
        id: auth.user.id,
        username: auth.user.username,
      });
      if (!stmt) {
        return jsonResponse({ error: 'Uno o più elementi di sincronizzazione non sono validi.' }, { status: 400 });
      }
      statements.push(stmt);

      const isDeleteItem = rawItem.deletedAt !== undefined && rawItem.deletedAt !== null;
      let resolvedProjectId: string | null = null;
      if (rawItem.entityType === 'project') {
        resolvedProjectId = rawItem.id;
      } else if (rawItem.entityType === 'task' || rawItem.entityType === 'section') {
        resolvedProjectId =
          isRecord(rawItem.data) && typeof rawItem.data.projectId === 'string'
            ? rawItem.data.projectId
            : existingProjectIdForItem;
        if (!resolvedProjectId && isDeleteItem && targetOwnerId === userId) {
          const table = rawItem.entityType === 'task' ? 'user_tasks' : 'user_sections';
          const ownRow = await env.DB.prepare(
            `SELECT project_id FROM ${table} WHERE user_id = ? AND id = ? LIMIT 1`
          )
            .bind(userId, rawItem.id)
            .first<{ project_id: string }>();
          resolvedProjectId = ownRow?.project_id ?? null;
        }
      }
      if (resolvedProjectId) {
        affectedProjectRefs.push({ ownerId: targetOwnerId, projectId: resolvedProjectId });
      }
      broadcastItems.push({
        entityType: rawItem.entityType,
        id: rawItem.id,
        updatedAt: Math.min(Math.floor(rawItem.updatedAt), now + 60_000),
        deletedAt: isDeleteItem ? rawItem.deletedAt : null,
        projectOwnerId: targetOwnerId,
        data: isRecord(rawItem.data)
          ? resolvedProjectId && (rawItem.entityType === 'task' || rawItem.entityType === 'section')
            ? { ...rawItem.data, projectId: rawItem.data.projectId ?? resolvedProjectId }
            : rawItem.data
          : resolvedProjectId && (rawItem.entityType === 'task' || rawItem.entityType === 'section')
            ? { projectId: resolvedProjectId }
            : undefined,
      });

      // If owner deletes a folder, clean up its shares
      if (
        targetOwnerId === userId &&
        rawItem.entityType === 'folder' &&
        rawItem.deletedAt !== undefined &&
        rawItem.deletedAt !== null
      ) {
        statements.push(
          env.DB.prepare(`DELETE FROM folder_shares WHERE folder_owner_id = ? AND folder_id = ?`).bind(
            userId,
            rawItem.id
          )
        );
      }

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

    broadcastSyncPush(env, ctx, {
      items: broadcastItems,
      actor: { id: auth.user.id, username: auth.user.username },
      originClientId,
      affectedProjectRefs,
    });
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
      env.DB.prepare(
        `UPDATE user_folders SET deleted_at = ?, updated_at = ?, sync_seq = ?
         WHERE user_id = ? AND deleted_at IS NULL`
      ).bind(now, now, seq, userId),
      env.DB.prepare(
        `UPDATE user_habits SET deleted_at = ?, updated_at = ?, sync_seq = ?
         WHERE user_id = ? AND deleted_at IS NULL`
      ).bind(now, now, seq, userId),
      env.DB.prepare(
        `UPDATE user_habit_checkins SET deleted_at = ?, updated_at = ?, sync_seq = ?
         WHERE user_id = ? AND deleted_at IS NULL`
      ).bind(now, now, seq, userId),
    ];

    for (const rawItem of bodyRes.data.items as SyncPushItem[]) {
      const stmt = buildUpsertStatement(env, userId, seq, rawItem, now, false, {
        id: auth.user.id,
        username: auth.user.username,
      });
      if (!stmt) {
        return jsonResponse({ error: 'Uno o più elementi del backup non sono validi.' }, { status: 400 });
      }
      statements.push(stmt);
    }

    await env.DB.batch(statements);

    const originClientId = request.headers.get('X-TaskFlow-Client-Id')?.trim().slice(0, 64) || undefined;
    broadcastSyncRequired(env, ctx, {
      userIds: [userId],
      reason: 'replace',
      actor: { id: auth.user.id, username: auth.user.username },
      originClientId,
    });

    return withRefreshedCookie(
      jsonResponse({ cursor: seq, replaced: bodyRes.data.items.length }),
      auth.refreshedCookie
    );
  }

  return null;
}
