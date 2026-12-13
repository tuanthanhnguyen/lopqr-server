CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  sample INTEGER DEFAULT 0 NOT NULL,
  created BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS real_course_code ON courses (owner, code) WHERE sample = 0;
CREATE INDEX IF NOT EXISTS course_owner ON courses (owner);

CREATE TABLE IF NOT EXISTS students (
  course_id TEXT NOT NULL,
  mssv TEXT NOT NULL,
  name TEXT NOT NULL,
  student_group TEXT NOT NULL,
  PRIMARY KEY (course_id, mssv),
  FOREIGN KEY (course_id) REFERENCES courses(id) ON UPDATE NO ACTION ON DELETE NO ACTION
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY NOT NULL,
  course_id TEXT NOT NULL,
  starts BIGINT NOT NULL,
  late BIGINT NOT NULL,
  closed BIGINT,
  FOREIGN KEY (course_id) REFERENCES courses(id) ON UPDATE NO ACTION ON DELETE NO ACTION
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_session ON sessions (course_id) WHERE closed IS NULL;
CREATE INDEX IF NOT EXISTS sessions_course ON sessions (course_id);

CREATE TABLE IF NOT EXISTS session_students (
  session_id TEXT NOT NULL,
  mssv TEXT NOT NULL,
  name TEXT NOT NULL,
  student_group TEXT NOT NULL,
  scanned BIGINT,
  received BIGINT,
  status TEXT,
  device_event_id TEXT,
  PRIMARY KEY (session_id, mssv),
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON UPDATE NO ACTION ON DELETE NO ACTION
);

CREATE TABLE IF NOT EXISTS instructor_accounts (
  username TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS instructor_accounts_owner_unique ON instructor_accounts (owner);

CREATE TABLE IF NOT EXISTS login_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS login_limit_expiry ON login_limits (expires);

CREATE TABLE IF NOT EXISTS login_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL,
  username TEXT NOT NULL,
  expires BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS login_session_expiry ON login_sessions (expires);

CREATE TABLE IF NOT EXISTS camera_rooms (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL,
  label TEXT NOT NULL,
  token_hash TEXT,
  token_issued BIGINT,
  revision INTEGER DEFAULT 0 NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS camera_rooms_token_hash_unique ON camera_rooms (token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS camera_room_label ON camera_rooms (owner, label);

CREATE TABLE IF NOT EXISTS camera_room_sessions (
  session_id TEXT PRIMARY KEY NOT NULL,
  room_id TEXT NOT NULL,
  assigned_at BIGINT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
  FOREIGN KEY (room_id) REFERENCES camera_rooms(id) ON UPDATE NO ACTION ON DELETE NO ACTION
);
CREATE INDEX IF NOT EXISTS camera_sessions_room ON camera_room_sessions (room_id);

CREATE TABLE IF NOT EXISTS camera_scan_events (
  room_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  mssv TEXT NOT NULL,
  scanned_at_ms BIGINT NOT NULL,
  outcome TEXT NOT NULL,
  status TEXT NOT NULL,
  attendance_scanned_at_ms BIGINT NOT NULL,
  received_at_ms BIGINT NOT NULL,
  PRIMARY KEY (room_id, event_id),
  FOREIGN KEY (room_id) REFERENCES camera_rooms(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
  FOREIGN KEY (session_id) REFERENCES camera_room_sessions(session_id) ON UPDATE NO ACTION ON DELETE NO ACTION
);
