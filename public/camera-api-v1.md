# LớpQR camera API v1

The camera firmware decodes a student QR and reports the MSSV over HTTPS. Each physical classroom (e.g. `D9-103`) is shared across all instructors and has its own permanent room access token. In **Camera phòng học**, any authenticated instructor creates the room and issues a setup QR once. When instructors schedule single or weekly recurring sessions in that room, the server automatically matches incoming scans by `(room_id, scanned_at_ms, mssv)` — no per-session manual camera assignment is needed. The token stays valid across sessions until it is replaced or revoked.

## Provisioning

Enter setup mode through a deliberate local action, such as a long press. Scan the instructor’s setup QR.

### Quick Pairing (default)

By default, the web dashboard generates a single-use, 10-minute pairing code encoded in a compact QR string:

- Minimal (`21×21` QR Version 1): `LQR1:<16-char code>`
- With optional Wi-Fi / custom origin: `LQR1|<16-char code>|<escaped-ssid>|<escaped-pass>[|<origin>]` (where `\` and `|` inside fields are backslash-escaped).

The 16-character code uses the unambiguous uppercase alphabet `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`. Exchange it once at `POST {base_url}/claim` (without `Authorization` header):

```json
{
  "code": "ABCD2345EFGH6789",
  "expected_room_id": "<optional room ID when queued scans exist>"
}
```

On HTTP 200, the server atomically consumes the pairing code, rotates the room access token, and returns the standard `GET /session` response along with `token` and any optional `config` (`flash`, `vflip`, `hmirror`, `cd`, `ntp`). On `expected_room_id` mismatch, the server returns `409 room_mismatch` without consuming the code.

### Legacy JSON provisioning

For older firmware or custom JSON envelopes, the instructor can toggle the legacy JSON QR mode:

```json
{
  "lopqr": {
    "v": 1,
    "base_url": "https://lopqr-server.onrender.com/api/v1/device",
    "room_id": "<room ID>",
    "token": "<room access token>"
  }
}
```

The instructor can rename the top-level `lopqr` key and add sibling metadata. If the firmware supports renamed keys, accept exactly one top-level object with the four fields above and `v: 1`. Allow JSON Unicode escapes and up to 500 bytes of input. Restrict `base_url` to the expected HTTPS origin and `/api/v1/device` path, or the origin deliberately configured for a self-hosted deployment. Verify the TLS certificate and hostname and disable redirects. Call `GET /session` with the new token and match `room.id` against the provisioned `room_id` before saving the configuration. Keep credentials in protected persistent storage and out of firmware source, logs, URLs, and normal student-scanning mode. Replacing a token invalidates the previous token immediately.

## Cache telemetry headers

Every authenticated device request (`GET /session`, `POST /scans`, `POST /scans/batch`) may include two optional integer headers so the server tracks whether the camera's local flash cache is clean:

- `X-Device-Queue`: number of queued scans still pending upload on the device (`>= 0`).
- `X-Device-Review`: number of quarantined scans in the device's review queue (`>= 0`).

`GET /session` also accepts optional query parameters `?q=<pending>&r=<review>` as a fallback, and `POST /scans/batch` accepts `pending_after` and `review_count` in its JSON body (taking precedence over headers). Whenever both effective counts equal `0`, the server records `last_clean_at = now`. Before closing a room-attached session, the web dashboard verifies that the room camera recently confirmed a clean cache (or warns the instructor and flags the session until the camera reconnects and confirms clean).

## Read room status and clock

Send `GET {base_url}/session` with `Authorization: Bearer <token>`. No instructor login or cookies are required.

```json
{
  "room": { "id": "<room ID>", "label": "D9-103" },
  "server_time_ms": 1796255100000,
  "max_delay_ms": 86400000,
  "mode": "room_schedule",
  "session": {
    "id": "<session ID>",
    "course_code": "MI1041",
    "opens_at_ms": 1796255100000,
    "late_at_ms": 1796255700000,
    "closes_at_ms": 1796262300000,
    "state": "open"
  }
}
```

Query on startup and reconnect, and periodically (e.g., every 60 seconds) to keep the UTC clock synchronized against `server_time_ms`, report `X-Device-Queue`/`X-Device-Review` telemetry, and display diagnostic status. `mode` is `"room_schedule"`, indicating that the firmware does **not** need to lock scans to `session.id`. `session` shows the currently open session (or next upcoming scheduled session, or `null`) and includes `closes_at_ms` when auto-close is configured. If an instructor clears device issues from the dashboard, `GET /session` and `POST /scans/batch` also include `review_cleared_at_ms` (Unix ms) so the firmware can clear its local review queue once when a newer timestamp arrives. All timestamps use UTC Unix milliseconds as 64-bit integers. The server caps timestamps up to 2 seconds ahead at the receipt time and rejects larger clock offsets.

## Report a single scan

Send `POST {base_url}/scans` with `Authorization: Bearer <token>` and `Content-Type: application/json`. Body limit is 2,048 bytes.

```json
{
  "event_id": "5ae5d94a-025e-46b9-8607-8dd04f3c5f34",
  "mssv": "00123456",
  "scanned_at_ms": 1796255130123
}
```

- `session_id` is **optional**. Omit `session_id` in room-schedule mode so the server matches `(room_id, scanned_at_ms, mssv)` against all classes open in that room at `scanned_at_ms` (including overlapping check-in windows between consecutive classes). Legacy clients that include `session_id` continue to be supported.
- Generate a random UUIDv4 once per scan. On retry use the same ID and the same payload.
- Keep MSSV as a string to preserve leading zeros. Send the decoded MSSV, extracted from the QR content if it contains other data. The server trims whitespace and uppercases letters. Valid identifiers contain 2–32 characters, start with a letter or digit and may also contain period, underscore and hyphen.
- Set `scanned_at_ms` when decoding succeeds. The room comes from the bearer token.

A successful request returns HTTP 200:

```json
{
  "event_id": "5ae5d94a-025e-46b9-8607-8dd04f3c5f34",
  "session_id": "<matched session ID>",
  "course_code": "MI1041",
  "mssv": "00123456",
  "scanned_at_ms": 1796255130123,
  "outcome": "recorded",
  "status": "ontime",
  "attendance_scanned_at_ms": 1796255130123,
  "received_at_ms": 1796255130356
}
```

`status` is `ontime` or `late`. The late threshold is inclusive. `outcome` is `recorded` for the event that writes the attendance row and `already_recorded` if that student already has a row for the matched session. In both cases `attendance_scanned_at_ms` and `received_at_ms` describe the stored attendance row, and `course_code` identifies the matched course. `scanned_at_ms` echoes the event time. Repeating an acknowledged event returns its original receipt and preserves the attendance row. This works even if the session has closed.

## Batch queue flush

To drain buffered scans efficiently over HTTPS, send `POST {base_url}/scans/batch` with `Authorization: Bearer <token>` and `Content-Type: application/json`. Body limit is 16,384 bytes and accepts 1–20 scan objects (/claim body limit is 1,024 bytes):

```json
{
  "scans": [
    {
      "event_id": "5ae5d94a-025e-46b9-8607-8dd04f3c5f34",
      "mssv": "00123456",
      "scanned_at_ms": 1796255130123
    }
  ],
  "pending_after": 0,
  "review_count": 0
}
```

Each scan in `scans` is processed independently in order with full idempotency (byte-identical items within one batch reuse the first item's result, still returning one result per input item in order); a single rejected scan does not block valid items in the same batch. A `401 invalid_token` error aborts the entire batch immediately. Otherwise, the response is HTTP 200:

```json
{
  "server_time_ms": 1796255131000,
  "results": [
    {
      "event_id": "5ae5d94a-025e-46b9-8607-8dd04f3c5f34",
      "http_status": 200,
      "outcome": "recorded",
      "status": "ontime",
      "session_id": "<matched session ID>",
      "course_code": "MI1041",
      "attendance_scanned_at_ms": 1796255130123,
      "received_at_ms": 1796255131000
    }
  ]
}
```

Rejected items appear in `results` with `{ "event_id", "http_status", "code", "error" }`.

### Rapid scans and cache sizing (~200 students)

A student holding up a QR produces many decodes, so the client must suppress duplicates before they reach the queue. Reference firmware limits (src/lopqr_client.cpp):

- Per-student dedup: the same MSSV is queued once per STUDENT_DEDUP_WINDOW_MS = 10 minutes (effective window is max(cooldown, 10 min)). Dedup state holds up to RECENT_SCAN_SLOTS = 256 distinct students (hashed MSSV, 4 KB RAM); a new student is never blocked, and the oldest entry is evicted when full. If a scan cannot be stored (capture queue busy or flash queue full), its dedup entry is cleared so the student can scan again.
- Cooldown cd (500–30000 ms, default 3000 ms) still debounces consecutive identical decodes; the 10-minute student window is applied on top.
- Capture hand-off queue: 32 events. Flash queue /queue.jsonl: at most MAX_QUEUE_ITEMS = 500 events; review queue at most 200. One class of ~200 students therefore queues about 200 events, so a full offline session fits with margin.
- Flush: the reference firmware sends up to 8 scans per POST /scans/batch (server maximum 20), so 200 queued scans drain in ~25 batches (≥10 at the server maximum). The server enforces no total pending limit.
- Web camera scanner (camera.tsx) keeps no offline queue; it applies an 8-second per-code cooldown (bounded to 512 tracked codes) on top of consecutive-code suppression.
- Server-side duplicates remain harmless: receipts are idempotent per event_id, and a second scan of the same student in a session returns lready_recorded.
## Offline queue and response handling

Persist the event (`event_id`, `mssv`, `scanned_at_ms`) in flash before acknowledging it as queued. Once provisioned with a reliable UTC clock, the camera can capture and queue scans even while offline without needing to know which class is running. On reconnect, upload queued events oldest first (in batches via `POST /scans/batch` or individually via `POST /scans`). The server accepts delayed scans for up to 24 hours if their scan times fall from a scheduled session's opening time (inclusive) to its effective closing time (`min(closed, closes_at)`, exclusive).

| HTTP / JSON code | Firmware behavior |
| --- | --- |
| 200 / `recorded`, `already_recorded` (in `outcome`) | Remove the event from the queue and show the returned attendance status and `course_code`. |
| 401 / `invalid_token` | Keep the queue, stop sending with that token, and request a new setup QR for the same room. |
| 400, 403, 413, 415 / `invalid_body` or 400 / `invalid_scan`, `invalid_batch` | Flag a firmware or configuration error for review. |
| 404 / `wrong_session` | (Legacy `session_id` mode only) Set aside the event and refresh the session for new scans. |
| 409 / `no_active_session` | Discard from pending queue and report that no scheduled class was open in this room at that timestamp (logged server-side; does not block the device review queue). |
| 409 / `outside_session` | (Legacy `session_id` mode only) Discard from pending queue and show that the session did not accept that timestamp (logged server-side). |
| 409 / `event_conflict` | Set aside the event in the review queue and flag unexpected reuse of a UUID. |
| 422 / `student_not_enrolled` | Discard from pending queue and report that the MSSV is not enrolled (logged server-side; does not block the device review queue). |
| 422 / `scan_expired` | Set aside the event in the review queue and report the reason. |
| 422 / `clock_ahead` | Resynchronize the clock. Keep the original payload and flag the event for review if the capture timestamp is unreliable. |
| Timeout, connection failure, 429, or 5xx | Keep the same event and retry with exponential backoff and jitter. Honor `Retry-After` when provided. |

Error responses use `{"code":"…","error":"…"}`. For Wi-Fi or server errors, a local display can distinguish **Queued** from **Recorded**. The first accepted attendance row wins across webcam, manual input and camera submissions. Keep student identifiers off diagnostic logs and keep any review queue protected.
