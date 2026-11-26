-- Project folders + Habit Tracker tables

ALTER TABLE user_projects ADD COLUMN folder_id TEXT;

CREATE TABLE IF NOT EXISTS user_folders (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  collapsed INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  sync_seq INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_user_folders_sync ON user_folders(user_id, sync_seq);

CREATE TABLE IF NOT EXISTS user_habits (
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
);

CREATE INDEX IF NOT EXISTS idx_user_habits_sync ON user_habits(user_id, sync_seq);

CREATE TABLE IF NOT EXISTS user_habit_checkins (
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
);

CREATE INDEX IF NOT EXISTS idx_user_habit_checkins_sync ON user_habit_checkins(user_id, sync_seq);
