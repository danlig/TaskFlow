-- Add Kanban status and estimated duration (minutes) for time-blocking

ALTER TABLE user_tasks ADD COLUMN kanban_status TEXT;
ALTER TABLE user_tasks ADD COLUMN estimated_minutes INTEGER;
