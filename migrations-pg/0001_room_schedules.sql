DROP INDEX IF EXISTS one_active_session;
DROP INDEX IF EXISTS camera_room_label;
CREATE UNIQUE INDEX IF NOT EXISTS camera_room_label_global ON camera_rooms (LOWER(label));

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS room_id TEXT REFERENCES camera_rooms(id) ON UPDATE NO ACTION ON DELETE NO ACTION;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS closes_at BIGINT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS series_id TEXT;

CREATE INDEX IF NOT EXISTS sessions_room_window ON sessions (room_id, starts, closes_at);

UPDATE sessions
SET room_id = (SELECT room_id FROM camera_room_sessions WHERE session_id = sessions.id)
WHERE room_id IS NULL;

ALTER TABLE camera_scan_events DROP CONSTRAINT IF EXISTS camera_scan_events_session_id_fkey;
ALTER TABLE camera_scan_events
  ADD CONSTRAINT camera_scan_events_session_id_fkey
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON UPDATE NO ACTION ON DELETE NO ACTION;

CREATE INDEX IF NOT EXISTS camera_scan_events_session ON camera_scan_events (session_id);
