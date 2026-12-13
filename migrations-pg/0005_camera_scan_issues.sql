ALTER TABLE camera_rooms ADD COLUMN IF NOT EXISTS review_cleared_at BIGINT;
CREATE TABLE IF NOT EXISTS camera_scan_issues (
  id TEXT PRIMARY KEY NOT NULL,
  room_id TEXT NOT NULL REFERENCES camera_rooms(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
  event_id TEXT,
  mssv TEXT,
  scanned_at_ms BIGINT,
  http_status INTEGER NOT NULL,
  code TEXT NOT NULL,
  error TEXT NOT NULL,
  received_at_ms BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS camera_scan_issues_room_time ON camera_scan_issues (room_id, received_at_ms);
