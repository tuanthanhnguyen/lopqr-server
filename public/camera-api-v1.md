# LớpQR camera API v1

The camera firmware decodes a student QR and reports the MSSV over HTTPS. Each physical classroom has its own token. In **Camera phòng học**, the instructor creates the room, issues a setup QR and assigns an open or scheduled attendance session. Close that session before assigning the next one to the same room. The token stays valid across sessions until it is replaced or revoked.

## Provisioning

Enter setup mode through a deliberate local action, such as a long press. Scan the instructor’s setup QR. The default JSON envelope is:

```json
{
  "lopqr": {
    "v": 1,
    "base_url": "https://diemdanh-qr-lop-hoc-ngoc.willedfluke128.chatgpt.site/api/v1/device",
    "room_id": "<room ID>",
    "token": "<room access token>"
  }
}
```

The instructor can rename the top-level `lopqr` key and add sibling metadata. If the firmware supports renamed keys, accept exactly one top-level object with the four fields above and `v: 1`. Allow JSON Unicode escapes and up to 500 bytes of input. Restrict `base_url` to the expected HTTPS origin and `/api/v1/device` path, or the origin deliberately configured for a self-hosted deployment. Verify the TLS certificate and hostname and disable redirects. Call `GET /session` with the new token and match `room.id` against the provisioned `room_id` before saving the configuration. Keep credentials in protected persistent storage and out of firmware source, logs, URLs, and normal student-scanning mode. Replacing a token invalidates the previous token immediately.

## Read the assigned session

Send `GET {base_url}/session` with `Authorization: Bearer <token>`. No instructor login or cookies are required.

```json
{
  "room": { "id": "<room ID>", "label": "D3-302" },
  "server_time_ms": 1796255100000,
  "max_delay_ms": 86400000,
  "session": {
    "id": "<session ID>",
    "course_code": "MI1041",
    "opens_at_ms": 1796255100000,
    "late_at_ms": 1796255700000,
    "state": "open"
  }
}
```

Query on startup and reconnect, and poll about every 10–15 seconds while connected. Use `session.id` as an opaque string. `session` is null when no open or scheduled session is assigned. A scheduled session changes to open at `opens_at_ms`. Use SNTP or another trustworthy clock source before starting scans and check it against `server_time_ms`. All timestamps use UTC Unix milliseconds as 64-bit integers. The server caps timestamps up to 2 seconds ahead at the receipt time and rejects larger clock offsets.

## Report a scan

Send `POST {base_url}/scans` with `Authorization: Bearer <token>` and `Content-Type: application/json`. Body limit is 2,048 bytes.

```json
{
  "event_id": "5ae5d94a-025e-46b9-8607-8dd04f3c5f34",
  "session_id": "<session ID from GET /session>",
  "mssv": "00123456",
  "scanned_at_ms": 1796255130123
}
```

- Generate a random UUIDv4 once per scan. On retry use the same ID and the same payload.
- Keep MSSV as a string to preserve leading zeros. Send the decoded MSSV, extracted from the QR content if it contains other data. The server trims whitespace and uppercases letters. Valid identifiers contain 2–32 characters, start with a letter or digit and may also contain period, underscore and hyphen.
- Set `scanned_at_ms` when decoding succeeds. The room comes from the bearer token. The server checks that the indicated session belongs to that room.

A successful request returns HTTP 200:

```json
{
  "event_id": "5ae5d94a-025e-46b9-8607-8dd04f3c5f34",
  "session_id": "<session ID>",
  "mssv": "00123456",
  "scanned_at_ms": 1796255130123,
  "outcome": "recorded",
  "status": "ontime",
  "attendance_scanned_at_ms": 1796255130123,
  "received_at_ms": 1796255130356
}
```

`status` is `ontime` or `late`. The late threshold is inclusive. `outcome` is `recorded` for the event that writes the attendance row and `already_recorded` if that student already has a row for the session. In both cases `attendance_scanned_at_ms` and `received_at_ms` describe the stored attendance row. `scanned_at_ms` echoes the event time. Repeating an acknowledged event returns its original receipt and preserves the attendance row. This works even if the session has closed.

## Offline queue and response handling

Persist the event in flash before acknowledging it as queued. When disconnected with a known session and a reliable clock, keep the original session ID and scan timestamp. If no session has been learned, show that attendance is unavailable. On reconnect, refresh the active session for new events and upload queued events oldest first. Keep each queued event attached to the session it was captured for. The server accepts delayed scans for up to 24 hours if their scan times fall from the classroom session opening time (inclusive) to its closing time (exclusive).

| HTTP / JSON code | Firmware behavior |
| --- | --- |
| 200 / `recorded`, `already_recorded` (in `outcome`) | Remove the event from the queue and show the returned attendance status. |
| 401 / `invalid_token` | Keep the queue, stop sending with that token, and request a new setup QR for the same room. |
| 400, 403, 413, 415 / `invalid_body` or 400 / `invalid_scan` | Flag a firmware or configuration error for review. |
| 404 / `wrong_session` | Set aside the event and refresh the session for new scans. |
| 409 / `outside_session` | Set aside the event and show that the session did not accept that timestamp. |
| 409 / `event_conflict` | Set aside the event and flag unexpected reuse of a UUID. |
| 422 / `student_not_enrolled`, `scan_expired` | Set aside the event and report the reason. |
| 422 / `clock_ahead` | Resynchronize the clock. Keep the original payload and flag the event for review if the capture timestamp is unreliable. |
| Timeout, connection failure, 429, or 5xx | Keep the same event and retry with exponential backoff and jitter. Honor `Retry-After` when provided. |

Error responses use `{"code":"…","error":"…"}`. For Wi-Fi or server errors, a local display can distinguish **Queued** from **Recorded**. The first accepted attendance row wins across webcam, manual input and camera submissions. Keep student identifiers off diagnostic logs and keep any review queue protected.
