ALTER TABLE instructor_accounts ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'instructor';
ALTER TABLE instructor_accounts ADD COLUMN IF NOT EXISTS created_at BIGINT;
