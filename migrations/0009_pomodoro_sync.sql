-- Per-user Pomodoro timer synchronization across logged-in devices

CREATE TABLE IF NOT EXISTS user_pomodoro (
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
);

CREATE INDEX IF NOT EXISTS idx_user_pomodoro_sync ON user_pomodoro(user_id, sync_seq);
