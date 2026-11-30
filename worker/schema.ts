import type { D1Database } from '@cloudflare/workers-types';

const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    username_normalized TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    status TEXT NOT NULL CHECK (status IN ('active', 'pending', 'suspended')),
    must_change_password INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    approved_at INTEGER,
    approved_by TEXT,
    last_login_at INTEGER,
    registration_ip TEXT,
    last_login_ip TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_users_status_created ON users(status, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    user_agent TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS auth_rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    window_start INTEGER NOT NULL,
    blocked_until INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS user_sync_state (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    current_seq INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS user_projects (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    is_inbox INTEGER NOT NULL DEFAULT 0,
    view_mode TEXT NOT NULL CHECK (view_mode IN ('list', 'board')),
    board_layout TEXT,
    folder_id TEXT,
    emoji TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    sync_seq INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_projects_sync ON user_projects(user_id, sync_seq)`,
  `CREATE TABLE IF NOT EXISTS user_sections (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    collapsed INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    sync_seq INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_sections_sync ON user_sections(user_id, sync_seq)`,
  `CREATE TABLE IF NOT EXISTS user_tasks (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    project_id TEXT NOT NULL,
    section_id TEXT,
    parent_id TEXT,
    priority INTEGER NOT NULL DEFAULT 4 CHECK (priority IN (1, 2, 3, 4)),
    due_date TEXT,
    due_time TEXT,
    recurrence_json TEXT,
    label_ids_json TEXT NOT NULL DEFAULT '[]',
    is_completed INTEGER NOT NULL DEFAULT 0,
    completed_at INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    kanban_status TEXT,
    estimated_minutes INTEGER,
    created_by_user_id TEXT,
    created_by_username TEXT,
    assigned_to_user_id TEXT,
    assigned_to_username TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    sync_seq INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_tasks_sync ON user_tasks(user_id, sync_seq)`,
  `CREATE TABLE IF NOT EXISTS user_labels (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    sync_seq INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_labels_sync ON user_labels(user_id, sync_seq)`,
  `CREATE TABLE IF NOT EXISTS user_filters (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    query TEXT NOT NULL,
    color TEXT NOT NULL,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    sync_seq INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_filters_sync ON user_filters(user_id, sync_seq)`,
  `CREATE TABLE IF NOT EXISTS project_shares (
    project_owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    shared_with_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (project_owner_id, project_id, shared_with_user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_project_shares_recipient ON project_shares(shared_with_user_id)`,
  `CREATE TABLE IF NOT EXISTS project_invites (
    id TEXT PRIMARY KEY,
    project_owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_project_invites_project ON project_invites(project_owner_id, project_id)`,
  `CREATE TABLE IF NOT EXISTS project_public_links (
    project_owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (project_owner_id, project_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_project_public_links_token ON project_public_links(token)`,
  `CREATE TABLE IF NOT EXISTS user_folders (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    emoji TEXT,
    collapsed INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    sync_seq INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_folders_sync ON user_folders(user_id, sync_seq)`,
  `CREATE TABLE IF NOT EXISTS folder_shares (
    folder_owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    folder_id TEXT NOT NULL,
    shared_with_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (folder_owner_id, folder_id, shared_with_user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_folder_shares_recipient ON folder_shares(shared_with_user_id)`,
  `CREATE TABLE IF NOT EXISTS user_habits (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '✨',
    color TEXT NOT NULL,
    frequency_json TEXT NOT NULL,
    goal_type TEXT NOT NULL CHECK (goal_type IN ('binary', 'quantitative')),
    target_value INTEGER NOT NULL DEFAULT 1,
    step_value INTEGER NOT NULL DEFAULT 1,
    unit TEXT NOT NULL DEFAULT '',
    auto_log INTEGER NOT NULL DEFAULT 0,
    reminders_json TEXT NOT NULL DEFAULT '[]',
    time_of_day TEXT NOT NULL DEFAULT 'anytime',
    pomodoro_minutes INTEGER,
    archived INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    sync_seq INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_habits_sync ON user_habits(user_id, sync_seq)`,
  `CREATE TABLE IF NOT EXISTS user_habit_checkins (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    habit_id TEXT NOT NULL,
    date TEXT NOT NULL,
    value INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    focus_minutes INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    sync_seq INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_habit_checkins_sync ON user_habit_checkins(user_id, sync_seq)`,
  `CREATE TABLE IF NOT EXISTS push_vapid_keys (
    id TEXT PRIMARY KEY,
    public_key TEXT NOT NULL,
    private_jwk TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'Europe/Rome',
    user_agent TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id)`,
  `CREATE TABLE IF NOT EXISTS push_sent_log (
    key TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sent_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_push_sent_log_sent_at ON push_sent_log(sent_at)`,
  `CREATE TABLE IF NOT EXISTS user_pomodoro (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK (phase IN ('focus', 'shortBreak', 'longBreak')),
    seconds_left INTEGER NOT NULL,
    end_time_ms INTEGER,
    is_running INTEGER NOT NULL DEFAULT 0,
    task_id TEXT,
    habit_id TEXT,
    completed_pomodoros INTEGER NOT NULL DEFAULT 0,
    session_minutes INTEGER NOT NULL DEFAULT 25,
    durations_json TEXT NOT NULL,
    controller_client_id TEXT,
    updated_at INTEGER NOT NULL,
    sync_seq INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_pomodoro_sync ON user_pomodoro(user_id, sync_seq)`,
];

const initializedDbs = new WeakSet<D1Database>();
const pendingInits = new WeakMap<D1Database, Promise<void>>();

/**
 * Ensures all required D1 tables and indexes exist before serving API requests.
 * Runs at most once per D1Database instance in the Worker isolate.
 */
export async function ensureDatabaseSchema(db: D1Database): Promise<void> {
  if (initializedDbs.has(db)) {
    return;
  }

  let promise = pendingInits.get(db);
  if (!promise) {
    promise = (async () => {
      await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));

      const userColsRes = await db.prepare(`PRAGMA table_info(users)`).all<{ name: string }>();
      const existingUserCols = new Set((userColsRes.results ?? []).map((c) => c.name));
      const alterStmts = [];
      if (!existingUserCols.has('registration_ip')) {
        alterStmts.push(db.prepare(`ALTER TABLE users ADD COLUMN registration_ip TEXT`));
      }
      if (!existingUserCols.has('last_login_ip')) {
        alterStmts.push(db.prepare(`ALTER TABLE users ADD COLUMN last_login_ip TEXT`));
      }

      const colsRes = await db.prepare(`PRAGMA table_info(user_tasks)`).all<{ name: string }>();
      const existingCols = new Set((colsRes.results ?? []).map((c) => c.name));
      if (!existingCols.has('kanban_status')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_tasks ADD COLUMN kanban_status TEXT`));
      }
      if (!existingCols.has('estimated_minutes')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_tasks ADD COLUMN estimated_minutes INTEGER`));
      }
      if (!existingCols.has('created_by_user_id')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_tasks ADD COLUMN created_by_user_id TEXT`));
      }
      if (!existingCols.has('created_by_username')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_tasks ADD COLUMN created_by_username TEXT`));
      }
      if (!existingCols.has('assigned_to_user_id')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_tasks ADD COLUMN assigned_to_user_id TEXT`));
      }
      if (!existingCols.has('assigned_to_username')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_tasks ADD COLUMN assigned_to_username TEXT`));
      }

      const projColsRes = await db.prepare(`PRAGMA table_info(user_projects)`).all<{ name: string }>();
      const existingProjCols = new Set((projColsRes.results ?? []).map((c) => c.name));
      if (!existingProjCols.has('board_layout')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_projects ADD COLUMN board_layout TEXT`));
      }
      if (!existingProjCols.has('folder_id')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_projects ADD COLUMN folder_id TEXT`));
      }
      if (!existingProjCols.has('emoji')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_projects ADD COLUMN emoji TEXT`));
      }

      const folderColsRes = await db.prepare(`PRAGMA table_info(user_folders)`).all<{ name: string }>();
      const existingFolderCols = new Set((folderColsRes.results ?? []).map((c) => c.name));
      if (!existingFolderCols.has('emoji')) {
        alterStmts.push(db.prepare(`ALTER TABLE user_folders ADD COLUMN emoji TEXT`));
      }

      if (alterStmts.length > 0) {
        await db.batch(alterStmts);
      }

      initializedDbs.add(db);
    })().finally(() => {
      pendingInits.delete(db);
    });
    pendingInits.set(db, promise);
  }

  await promise;
}
