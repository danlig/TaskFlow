-- Store extended board layout ('workflow' vs 'board') without altering existing CHECK constraint

ALTER TABLE user_projects ADD COLUMN board_layout TEXT;
