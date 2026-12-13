CREATE TABLE IF NOT EXISTS camera_pairing_codes (
  code_hash TEXT PRIMARY KEY NOT NULL,
  room_id TEXT NOT NULL REFERENCES camera_rooms(id) ON UPDATE NO ACTION ON DELETE NO ACTION,
  config_json TEXT,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  consumed_at BIGINT
);
CREATE INDEX IF NOT EXISTS camera_pairing_codes_room ON camera_pairing_codes (room_id);
CREATE INDEX IF NOT EXISTS camera_pairing_codes_expires ON camera_pairing_codes (expires_at);
