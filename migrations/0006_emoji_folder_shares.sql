-- Emoji on projects & folders + folder sharing table

ALTER TABLE user_projects ADD COLUMN emoji TEXT;
ALTER TABLE user_folders ADD COLUMN emoji TEXT;

CREATE TABLE IF NOT EXISTS folder_shares (
  folder_owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL,
  shared_with_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (folder_owner_id, folder_id, shared_with_user_id)
);

CREATE INDEX IF NOT EXISTS idx_folder_shares_recipient ON folder_shares(shared_with_user_id);
