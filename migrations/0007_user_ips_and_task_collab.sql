-- User IP tracking + task creator/assignee metadata for collaborative projects

ALTER TABLE users ADD COLUMN registration_ip TEXT;
ALTER TABLE users ADD COLUMN last_login_ip TEXT;

ALTER TABLE user_tasks ADD COLUMN created_by_user_id TEXT;
ALTER TABLE user_tasks ADD COLUMN created_by_username TEXT;
ALTER TABLE user_tasks ADD COLUMN assigned_to_user_id TEXT;
ALTER TABLE user_tasks ADD COLUMN assigned_to_username TEXT;
