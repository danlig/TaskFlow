-- Project sharing: direct user shares, reusable invite codes, and public read-only links

CREATE TABLE IF NOT EXISTS project_shares (
  project_owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  shared_with_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_owner_id, project_id, shared_with_user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_shares_recipient ON project_shares(shared_with_user_id);

CREATE TABLE IF NOT EXISTS project_invites (
  id TEXT PRIMARY KEY,
  project_owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_project_invites_project ON project_invites(project_owner_id, project_id);

CREATE TABLE IF NOT EXISTS project_public_links (
  project_owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_owner_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_project_public_links_token ON project_public_links(token);
