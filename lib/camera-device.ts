import { RequestIssue } from "./attendance-server";
import { isCameraOnline } from "./clock";
import { cleanMssv, validMssv } from "./roster";

export const deviceBasePath = "/api/v1/device";
const maxDelayMs = 24 * 60 * 60 * 1000;
const futureToleranceMs = 2000;
const pairAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const pairCodeRegex = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$/;
const pairCodeTtlMs = 10 * 60 * 1000;

export type DeviceSetupConfig = {
  flash?: number;
  vflip?: 0 | 1;
  hmirror?: 0 | 1;
  cd?: number;
  ntp?: string;
};

export type RoomScheduleItem = {
  id: string;
  courseCode: string;
  courseTitle: string;
  starts: number;
  late: number;
  closesAt: number | null;
  closed: number | null;
  owned: boolean;
};

export type CameraScanIssue = {
  id: string;
  eventId: string | null;
  mssv: string | null;
  scannedAtMs: number | null;
  httpStatus: number;
  code: string;
  error: string;
  receivedAtMs: number;
};

export type CameraRoom = {
  id: string;
  label: string;
  ownerUsername: string | null;
  canDelete: boolean;
  issuedAt: number | null;
  revision: number;
  online: boolean;
  lastSeenAt: number | null;
  lastCleanAt: number | null;
  pendingCount: number | null;
  reviewCount: number | null;
  reviewClearedAt: number | null;
  totalSessions: number;
  sessionId: string | null;
  schedule: RoomScheduleItem[];
  issues: CameraScanIssue[];
};

export type DeviceTelemetry = {
  pendingCount: number | null;
  reviewCount: number | null;
};

type RoomSessionRow = {
  id: string;
  course_code: string;
  opens_at_ms: number;
  late_at_ms: number;
  closes_at_ms: number | null;
};

type CandidateSession = RoomSessionRow & {
  closed_at_ms: number | null;
};

type ScanInput = { event_id: string; session_id: string | null; mssv: string; scanned_at_ms: number };
type Receipt = {
  event_id: string;
  session_id: string;
  course_code: string | null;
  mssv: string;
  scanned_at_ms: number;
  outcome: "recorded" | "already_recorded";
  status: "ontime" | "late";
  attendance_scanned_at_ms: number;
  received_at_ms: number;
};
type BatchResultItem =
  | {
      event_id: string;
      http_status: 200;
      outcome: "recorded" | "already_recorded";
      status: "ontime" | "late";
      session_id: string;
      course_code: string | null;
      attendance_scanned_at_ms: number;
      received_at_ms: number;
    }
  | {
      event_id: string;
      http_status: number;
      code: string;
      error: string;
    };
type Access = { id: string; label: string; hash: string; reviewClearedAt: number | null };
type Input = Record<string, unknown>;

function parseFlag01(raw: unknown, field: string): 0 | 1 {
  if (raw === true || raw === 1) return 1;
  if (raw === false || raw === 0) return 0;
  throw new RequestIssue(`Giá trị ${field} không hợp lệ (chỉ nhận 0 hoặc 1).`);
}

function parseDeviceSetupConfig(raw: unknown): DeviceSetupConfig | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new RequestIssue("Cấu hình thiết bị không hợp lệ.");
  }
  const obj = raw as Record<string, unknown>;
  const out: DeviceSetupConfig = {};
  if (obj.flash !== undefined && obj.flash !== null && obj.flash !== "") {
    if (typeof obj.flash !== "number" || !Number.isSafeInteger(obj.flash) || obj.flash < 0 || obj.flash > 255) {
      throw new RequestIssue("Độ sáng đèn Flash cần là số nguyên từ 0 đến 255.");
    }
    out.flash = obj.flash;
  }
  if (obj.vflip !== undefined && obj.vflip !== null) {
    out.vflip = parseFlag01(obj.vflip, "vflip");
  }
  if (obj.hmirror !== undefined && obj.hmirror !== null) {
    out.hmirror = parseFlag01(obj.hmirror, "hmirror");
  }
  if (obj.cd !== undefined && obj.cd !== null && obj.cd !== "") {
    if (typeof obj.cd !== "number" || !Number.isSafeInteger(obj.cd) || obj.cd < 500 || obj.cd > 30000) {
      throw new RequestIssue("Thời gian chống quét trùng (cd) cần từ 500 đến 30000 ms.");
    }
    out.cd = obj.cd;
  }
  if (obj.ntp !== undefined && obj.ntp !== null && obj.ntp !== "") {
    if (typeof obj.ntp !== "string") throw new RequestIssue("Máy chủ NTP không hợp lệ.");
    const ntp = obj.ntp.trim();
    if (!ntp || ntp.length > 64 || /\s/.test(ntp)) {
      throw new RequestIssue("Máy chủ NTP cần dài 1–64 ký tự và không chứa khoảng trắng.");
    }
    out.ntp = ntp;
  }
  return Object.keys(out).length > 0 ? out : null;
}

async function tokenHash(token: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function deviceIssue(code: string, status: number, message: string) {
  return new RequestIssue(message, status, { code });
}

function parseNonNegInt(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 0 && raw <= 1000000 ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d{1,7}$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 0 && n <= 1000000 ? n : null;
  }
  return null;
}

export function parseTelemetryHeaders(req: Request, url?: URL): DeviceTelemetry {
  const hPending = parseNonNegInt(req.headers.get("X-Device-Queue"));
  const hReview = parseNonNegInt(req.headers.get("X-Device-Review"));
  const qPending = url ? parseNonNegInt(url.searchParams.get("q")) : null;
  const qReview = url ? parseNonNegInt(url.searchParams.get("r")) : null;
  return {
    pendingCount: hPending ?? qPending,
    reviewCount: hReview ?? qReview,
  };
}

export async function recordDeviceTelemetry(
  db: D1Database,
  roomId: string,
  received: number,
  pendingCount: number | null,
  reviewCount: number | null
) {
  await db.prepare(
    "UPDATE camera_rooms SET " +
    "last_seen_at=?," +
    "pending_count=COALESCE(CAST(? AS INTEGER),pending_count)," +
    "review_count=COALESCE(CAST(? AS INTEGER),review_count)," +
    "last_clean_at=CASE WHEN COALESCE(CAST(? AS INTEGER),pending_count)=0 AND COALESCE(CAST(? AS INTEGER),review_count)=0 THEN ? ELSE last_clean_at END " +
    "WHERE id=?"
  ).bind(received, pendingCount, reviewCount, pendingCount, reviewCount, received, roomId).run();
}

export async function recordCameraScanIssue(
  db: D1Database,
  roomId: string,
  rawScan: Input | null,
  httpStatus: number,
  code: string,
  error: string,
  received: number
) {
  const rawEv = rawScan && typeof rawScan.event_id === "string" ? rawScan.event_id.trim() : "";
  const eventId = rawEv ? rawEv.slice(0, 64) : null;
  const rawMssv = rawScan && typeof rawScan.mssv === "string" ? cleanMssv(rawScan.mssv) : "";
  const mssv = rawMssv ? rawMssv.slice(0, 32) : null;
  const rawTs = rawScan?.scanned_at_ms;
  const scannedAtMs = typeof rawTs === "number" && Number.isSafeInteger(rawTs) && rawTs > 0 ? rawTs : null;
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare(
      "INSERT INTO camera_scan_issues(id,room_id,event_id,mssv,scanned_at_ms,http_status,code,error,received_at_ms) VALUES(?,?,?,?,?,?,?,?,?)"
    ).bind(id, roomId, eventId, mssv, scannedAtMs, httpStatus, code.slice(0, 64), error.slice(0, 240), received),
    db.prepare(
      "DELETE FROM camera_scan_issues WHERE room_id=? AND id NOT IN " +
      "(SELECT id FROM camera_scan_issues WHERE room_id=? ORDER BY received_at_ms DESC,id DESC LIMIT 30)"
    ).bind(roomId, roomId),
  ]);
}

export async function cameraRooms(db: D1Database, owner: string, now = Date.now(), isAdmin = false) {
  const roomRows = (await db.prepare(
    'SELECT r.id,r.label,r.owner,a.username AS "ownerUsername",r.token_issued AS "issuedAt",r.revision,' +
    'r.last_seen_at AS "lastSeenAt",r.last_clean_at AS "lastCleanAt",' +
    'r.pending_count AS "pendingCount",r.review_count AS "reviewCount",' +
    'r.review_cleared_at AS "reviewClearedAt",' +
    '(SELECT COUNT(*) FROM sessions s WHERE s.room_id=r.id) AS "totalSessions" ' +
    "FROM camera_rooms r LEFT JOIN instructor_accounts a ON a.owner=r.owner " +
    "ORDER BY LOWER(r.label),r.id"
  ).all<{
    id: string;
    label: string;
    owner: string;
    ownerUsername: string | null;
    issuedAt: number | null;
    revision: number;
    lastSeenAt: number | null;
    lastCleanAt: number | null;
    pendingCount: number | null;
    reviewCount: number | null;
    reviewClearedAt: number | null;
    totalSessions: number;
  }>()).results;

  const scheduleRows = (await db.prepare(
    'SELECT s.id,s.room_id AS "roomId",c.code AS "courseCode",c.title AS "courseTitle",' +
    's.starts,s.late,s.closes_at AS "closesAt",s.closed,c.owner AS "owner" ' +
    "FROM sessions s JOIN courses c ON c.id=s.course_id " +
    "WHERE s.room_id IS NOT NULL AND s.closed IS NULL AND (s.closes_at IS NULL OR s.closes_at>?) " +
    "ORDER BY s.starts ASC,s.id ASC"
  ).bind(now).all<{
    id: string;
    roomId: string;
    courseCode: string;
    courseTitle: string;
    starts: number;
    late: number;
    closesAt: number | null;
    closed: number | null;
    owner: string;
  }>()).results;

  const issueRows = (await db.prepare(
    'SELECT id,room_id AS "roomId",event_id AS "eventId",mssv,scanned_at_ms AS "scannedAtMs",' +
    'http_status AS "httpStatus",code,error,received_at_ms AS "receivedAtMs" ' +
    "FROM camera_scan_issues ORDER BY received_at_ms DESC,id DESC"
  ).all<CameraScanIssue & { roomId: string }>()).results;

  const issuesByRoom = new Map<string, CameraScanIssue[]>();
  for (const row of issueRows) {
    const list = issuesByRoom.get(row.roomId) ?? [];
    if (list.length < 30) {
      list.push({
        id: row.id,
        eventId: row.eventId,
        mssv: row.mssv,
        scannedAtMs: row.scannedAtMs,
        httpStatus: row.httpStatus,
        code: row.code,
        error: row.error,
        receivedAtMs: row.receivedAtMs,
      });
      issuesByRoom.set(row.roomId, list);
    }
  }

  const byRoom = new Map<string, RoomScheduleItem[]>();
  for (const row of scheduleRows) {
    const list = byRoom.get(row.roomId) ?? [];
    list.push({
      id: row.id,
      courseCode: row.courseCode,
      courseTitle: row.courseTitle,
      starts: row.starts,
      late: row.late,
      closesAt: row.closesAt,
      closed: row.closed,
      owned: row.owner === owner,
    });
    byRoom.set(row.roomId, list);
  }

  const rooms: CameraRoom[] = roomRows.map(r => {
    const schedule = byRoom.get(r.id) ?? [];
    const current = schedule.find(s => s.starts <= now) ?? schedule[0] ?? null;
    return {
      id: r.id,
      label: r.label,
      ownerUsername: r.ownerUsername,
      canDelete: isAdmin || r.owner === owner,
      issuedAt: r.issuedAt,
      revision: r.revision,
      online: isCameraOnline({ issuedAt: r.issuedAt, lastSeenAt: r.lastSeenAt }, now),
      lastSeenAt: r.lastSeenAt,
      lastCleanAt: r.lastCleanAt,
      pendingCount: r.pendingCount,
      reviewCount: r.reviewCount,
      reviewClearedAt: r.reviewClearedAt,
      totalSessions: r.totalSessions,
      sessionId: current?.id ?? null,
      schedule,
      issues: issuesByRoom.get(r.id) ?? [],
    };
  });
  return { rooms };
}

export async function deleteRoomData(db: D1Database, roomId: string) {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE room_id=?").bind(roomId).first<{ n: number }>();
  const detachedSessions = row?.n ?? 0;
  await db.batch([
    db.prepare("UPDATE sessions SET room_id=NULL WHERE room_id=?").bind(roomId),
    db.prepare("DELETE FROM camera_room_sessions WHERE room_id=?").bind(roomId),
    db.prepare("DELETE FROM camera_scan_events WHERE room_id=?").bind(roomId),
    db.prepare("DELETE FROM camera_scan_issues WHERE room_id=?").bind(roomId),
    db.prepare("DELETE FROM camera_pairing_codes WHERE room_id=?").bind(roomId),
    db.prepare("DELETE FROM camera_rooms WHERE id=?").bind(roomId),
  ]);
  return { deleted: roomId, detachedSessions };
}

export async function changeCameraRoom(db: D1Database, owner: string, body: Input, now: number, isAdmin = false) {
  if (body.action === "create") {
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label || label.length > 80) throw new RequestIssue("Nhập tên phòng dài từ 1–80 ký tự.");
    const id = crypto.randomUUID();
    const result = await db.prepare("INSERT INTO camera_rooms(id,owner,label) VALUES(?,?,?) ON CONFLICT DO NOTHING")
      .bind(id, owner, label).run();
    if (!result.meta.changes) throw new RequestIssue("Tên phòng này đã có.", 409);
    return { roomId: id };
  }

  const id = typeof body.roomId === "string" ? body.roomId : "";
  const existing = await db.prepare("SELECT id,owner,label,revision FROM camera_rooms WHERE id=?").bind(id).first<{ id: string; owner: string; label: string; revision: number }>();
  if (!existing) {
    throw new RequestIssue("Không tìm thấy phòng học.", 404);
  }

  if (body.action === "rename") {
    if (!isAdmin && existing.owner !== owner) {
      throw new RequestIssue("Chỉ người tạo phòng hoặc quản trị viên mới có thể đổi tên phòng này.", 403);
    }
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label || label.length > 80) throw new RequestIssue("Nhập tên phòng dài từ 1–80 ký tự.");
    try {
      await db.prepare("UPDATE camera_rooms SET label=? WHERE id=?").bind(label, id).run();
    } catch (e) {
      if (String(e).includes("UNIQUE constraint") || (e as { code?: string })?.code === "23505") {
        throw new RequestIssue("Tên phòng này đã có.", 409);
      }
      throw e;
    }
    return { roomId: id };
  }

  if (body.action === "delete") {
    if (!isAdmin && existing.owner !== owner) {
      throw new RequestIssue("Chỉ người tạo phòng hoặc quản trị viên mới có thể xóa phòng này.", 403);
    }
    return deleteRoomData(db, id);
  }

  if (body.action === "assign") {
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    const session = await db.prepare(
      "SELECT s.id,s.closed FROM sessions s JOIN courses c ON c.id=s.course_id WHERE s.id=? AND c.owner=?"
    ).bind(sessionId, owner).first<{ id: string; closed: number | null }>();
    if (!session) throw new RequestIssue("Không tìm thấy buổi điểm danh.", 404);
    if (session.closed !== null) throw new RequestIssue("Buổi học đã đóng.", 409);
    const [, updated] = await db.batch([
      db.prepare("DELETE FROM camera_room_sessions WHERE session_id=?").bind(sessionId),
      db.prepare("UPDATE sessions SET room_id=? WHERE id=? AND closed IS NULL").bind(id, sessionId),
    ]);
    if (!updated.meta.changes) throw new RequestIssue("Buổi học đã đóng.", 409);
    return { roomId: id, sessionId };
  }

  if (body.action === "clear_issues") {
    await db.batch([
      db.prepare("DELETE FROM camera_scan_issues WHERE room_id=?").bind(id),
      db.prepare("UPDATE camera_rooms SET review_cleared_at=? WHERE id=?").bind(now, id),
    ]);
    return { roomId: id, clearedAt: now };
  }

  if (body.action === "pair") {
    if (typeof body.revision !== "number" || !Number.isSafeInteger(body.revision)) {
      throw new RequestIssue("Hãy tải lại danh sách phòng.");
    }
    if (existing.revision !== body.revision) {
      throw new RequestIssue("Mã truy cập đã thay đổi. Hãy tải lại danh sách phòng.", 409);
    }
    const config = parseDeviceSetupConfig(body.config);
    const code = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => pairAlphabet[byte & 31]).join("");
    const codeHash = await tokenHash(code);
    const expiresAt = now + pairCodeTtlMs;
    await db.batch([
      db.prepare("DELETE FROM camera_pairing_codes WHERE expires_at<=?").bind(now),
      db.prepare("DELETE FROM camera_pairing_codes WHERE room_id=?").bind(id),
      db.prepare("INSERT INTO camera_pairing_codes(code_hash,room_id,config_json,created_at,expires_at) VALUES(?,?,?,?,?)")
        .bind(codeHash, id, config ? JSON.stringify(config) : null, now, expiresAt),
    ]);
    return { roomId: id, code, expiresAt, ...(config ? { config } : {}) };
  }

  if (body.action !== "issue" && body.action !== "revoke") throw new RequestIssue("Thao tác không hợp lệ.");
  if (typeof body.revision !== "number" || !Number.isSafeInteger(body.revision)) {
    throw new RequestIssue("Hãy tải lại danh sách phòng.");
  }
  const token = body.action === "issue"
    ? "lqr_cam_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("")
    : null;
  const hash = token ? await tokenHash(token) : null;
  const [, result] = await db.batch([
    db.prepare("DELETE FROM camera_pairing_codes WHERE room_id=? AND EXISTS (SELECT 1 FROM camera_rooms WHERE id=? AND revision=?)")
      .bind(id, id, body.revision),
    db.prepare("UPDATE camera_rooms SET token_hash=?,token_issued=?,revision=revision+1 WHERE id=? AND revision=?")
      .bind(hash, token ? now : null, id, body.revision),
  ]);
  if (!result.meta.changes) throw new RequestIssue("Mã truy cập đã thay đổi. Hãy tải lại danh sách phòng.", 409);
  return token ? { roomId: id, token } : { roomId: id };
}

function invalidToken() {
  return deviceIssue("invalid_token", 401, "A valid classroom access token is required.");
}

export async function deviceAccess(db: D1Database, req: Request): Promise<Access> {
  const match = /^Bearer (lqr_cam_[a-f0-9]{64})$/i.exec(req.headers.get("Authorization") ?? "");
  if (!match) throw invalidToken();
  const hash = await tokenHash(match[1]);
  const room = await db.prepare('SELECT id,label,review_cleared_at AS "reviewClearedAt" FROM camera_rooms WHERE token_hash=?')
    .bind(hash).first<{ id: string; label: string; reviewClearedAt: number | null }>();
  if (!room) throw invalidToken();
  return { id: room.id, label: room.label, hash, reviewClearedAt: room.reviewClearedAt };
}

export async function deviceSession(db: D1Database, access: Access, now: number) {
  let active = await db.prepare(
    "SELECT s.id,c.code AS course_code,s.starts AS opens_at_ms,s.late AS late_at_ms,s.closes_at AS closes_at_ms " +
    "FROM sessions s JOIN courses c ON c.id=s.course_id " +
    "WHERE s.room_id=? AND s.closed IS NULL AND (s.closes_at IS NULL OR s.closes_at>?) AND s.starts<=? " +
    "ORDER BY s.starts DESC,s.id ASC LIMIT 1"
  ).bind(access.id, now, now).first<RoomSessionRow>();

  let state: "open" | "scheduled" = "open";
  if (!active) {
    active = await db.prepare(
      "SELECT s.id,c.code AS course_code,s.starts AS opens_at_ms,s.late AS late_at_ms,s.closes_at AS closes_at_ms " +
      "FROM sessions s JOIN courses c ON c.id=s.course_id " +
      "WHERE s.room_id=? AND s.closed IS NULL AND (s.closes_at IS NULL OR s.closes_at>?) AND s.starts>? " +
      "ORDER BY s.starts ASC,s.id ASC LIMIT 1"
    ).bind(access.id, now, now).first<RoomSessionRow>();
    state = "scheduled";
  }

  return {
    room: { id: access.id, label: access.label },
    server_time_ms: now,
    max_delay_ms: maxDelayMs,
    mode: "room_schedule",
    ...(access.reviewClearedAt !== null ? { review_cleared_at_ms: access.reviewClearedAt } : {}),
    session: active === null ? null : {
      id: active.id,
      course_code: active.course_code,
      opens_at_ms: active.opens_at_ms,
      late_at_ms: active.late_at_ms,
      ...(active.closes_at_ms !== null ? { closes_at_ms: active.closes_at_ms } : {}),
      state,
    },
  };
}

export async function deviceClaim(
  db: D1Database,
  body: Input,
  received: number,
  ip: string,
  telemetry?: DeviceTelemetry
) {
  const span = 10 * 60 * 1000;
  const bucket = "device-claim:" + await tokenHash(ip) + ":" + Math.floor(received / span);
  const limitRow = await db.prepare(
    "INSERT INTO login_limits (bucket, attempts, expires) VALUES(?,1,?) " +
    "ON CONFLICT(bucket) DO UPDATE SET attempts=login_limits.attempts+1 RETURNING attempts"
  ).bind(bucket, received + span).first<{ attempts: number }>();
  if (!limitRow || limitRow.attempts > 30) {
    throw deviceIssue("rate_limited", 429, "Too many pairing attempts. Try again later.");
  }

  const rawCode = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  if (!pairCodeRegex.test(rawCode)) {
    throw deviceIssue("invalid_pairing_code", 400, "Provide a valid 16-character pairing code.");
  }

  const rawExpected = body.expected_room_id;
  let expectedRoomId: string | null = null;
  if (rawExpected !== undefined && rawExpected !== null && rawExpected !== "") {
    if (typeof rawExpected !== "string" || rawExpected.length > 128) {
      throw deviceIssue("invalid_pairing_code", 400, "Invalid expected_room_id.");
    }
    expectedRoomId = rawExpected;
  }

  const codeHash = await tokenHash(rawCode);
  const row = await db.prepare(
    'SELECT p.room_id,p.config_json,p.expires_at,p.consumed_at,r.label,r.review_cleared_at AS "reviewClearedAt" ' +
    "FROM camera_pairing_codes p JOIN camera_rooms r ON r.id=p.room_id " +
    "WHERE p.code_hash=?"
  ).bind(codeHash).first<{
    room_id: string;
    config_json: string | null;
    expires_at: number;
    consumed_at: number | null;
    label: string;
    reviewClearedAt: number | null;
  }>();

  if (!row || row.consumed_at !== null || row.expires_at <= received) {
    throw deviceIssue("invalid_pairing_code", 401, "Pairing code is invalid or expired.");
  }

  if (expectedRoomId && row.room_id !== expectedRoomId) {
    throw deviceIssue("room_mismatch", 409, "Pairing code belongs to a different classroom.");
  }

  const token = "lqr_cam_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
  const hash = await tokenHash(token);

  const [consumeRes, roomRes] = await db.batch([
    db.prepare(
      "UPDATE camera_pairing_codes SET consumed_at=? WHERE code_hash=? AND consumed_at IS NULL AND expires_at>?"
    ).bind(received, codeHash, received),
    db.prepare(
      "UPDATE camera_rooms SET token_hash=?,token_issued=?,revision=revision+1 WHERE id=? " +
      "AND EXISTS (SELECT 1 FROM camera_pairing_codes WHERE code_hash=? AND consumed_at=?)"
    ).bind(hash, received, row.room_id, codeHash, received),
  ]);

  if (!consumeRes.meta.changes || !roomRes.meta.changes) {
    throw deviceIssue("invalid_pairing_code", 401, "Pairing code is invalid or expired.");
  }

  const sessionData = await deviceSession(db, { id: row.room_id, label: row.label, hash, reviewClearedAt: row.reviewClearedAt }, received);
  await recordDeviceTelemetry(db, row.room_id, received, telemetry?.pendingCount ?? null, telemetry?.reviewCount ?? null);

  let config: DeviceSetupConfig | null = null;
  if (row.config_json) {
    try {
      config = JSON.parse(row.config_json) as DeviceSetupConfig;
    } catch {
      config = null;
    }
  }

  return {
    ...sessionData,
    token,
    ...(config ? { config } : {}),
  };
}

function parseScan(body: Input): ScanInput {
  const { event_id, session_id, mssv, scanned_at_ms } = body;
  const student = typeof mssv === "string" ? cleanMssv(mssv) : "";
  const hasSession = session_id !== undefined && session_id !== null && session_id !== "";
  if (
    typeof event_id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(event_id) ||
    (hasSession && (typeof session_id !== "string" || session_id.length > 128)) ||
    !validMssv(student) ||
    typeof scanned_at_ms !== "number" || !Number.isSafeInteger(scanned_at_ms) || scanned_at_ms <= 0
  ) {
    throw deviceIssue("invalid_scan", 400, "Provide a UUIDv4 event_id, MSSV string, Unix timestamp in milliseconds, and optional session_id.");
  }
  return {
    event_id: event_id.toLowerCase(),
    session_id: hasSession ? (session_id as string) : null,
    mssv: student,
    scanned_at_ms,
  };
}

function matchingReceipt(scan: ScanInput, receipt: Receipt) {
  if (
    (scan.session_id !== null && scan.session_id !== receipt.session_id) ||
    scan.mssv !== receipt.mssv ||
    scan.scanned_at_ms !== receipt.scanned_at_ms
  ) {
    throw deviceIssue("event_conflict", 409, "This event_id is already associated with a different scan.");
  }
  return receipt;
}

const receiptInsertFields = "event_id,session_id,mssv,scanned_at_ms,outcome,status,attendance_scanned_at_ms,received_at_ms";
const receiptSelectFields =
  "e.event_id,e.session_id,c.code AS course_code,e.mssv,e.scanned_at_ms,e.outcome,e.status,e.attendance_scanned_at_ms,e.received_at_ms";

export async function deviceScan(db: D1Database, access: Access, body: Input, received: number) {
  const scan = parseScan(body);
  const { event_id, session_id, mssv, scanned_at_ms } = scan;
  const findReceipt = () => db.prepare(
    "SELECT " + receiptSelectFields + " FROM camera_scan_events e " +
    "LEFT JOIN sessions s ON s.id=e.session_id LEFT JOIN courses c ON c.id=s.course_id " +
    "WHERE e.room_id=? AND e.event_id=? " +
    "AND EXISTS (SELECT 1 FROM camera_rooms WHERE id=? AND token_hash=?)"
  ).bind(access.id, event_id, access.id, access.hash).first<Receipt>();

  const previous = await findReceipt();
  if (previous) return matchingReceipt(scan, previous);
  if (scanned_at_ms > received + futureToleranceMs) throw deviceIssue("clock_ahead", 422, "Synchronize the device clock.");
  if (scanned_at_ms < received - maxDelayMs) throw deviceIssue("scan_expired", 422, "The scan is older than 24 hours.");
  const time = Math.min(scanned_at_ms, received);

  if (session_id === null) {
    const candidates = (await db.prepare(
      "SELECT s.id,c.code AS course_code,s.starts AS opens_at_ms,s.late AS late_at_ms," +
      "s.closes_at AS closes_at_ms,s.closed AS closed_at_ms " +
      "FROM sessions s JOIN courses c ON c.id=s.course_id " +
      "WHERE s.room_id=? AND s.starts<=? AND (s.closes_at IS NULL OR ?<s.closes_at) AND (s.closed IS NULL OR ?<s.closed) " +
      "ORDER BY s.starts DESC,s.id ASC"
    ).bind(access.id, time, time, time).all<CandidateSession>()).results;

    if (!candidates.length) {
      if (!await db.prepare("SELECT id FROM camera_rooms WHERE id=? AND token_hash=?").bind(access.id, access.hash).first()) {
        throw invalidToken();
      }
      throw deviceIssue("no_active_session", 409, "No scheduled class is open in this room at that time.");
    }

    const placeholders = candidates.map(() => "?").join(",");
    const enrollments = (await db.prepare(
      "SELECT session_id,scanned FROM session_students WHERE mssv=? AND session_id IN (" + placeholders + ")"
    ).bind(mssv, ...candidates.map(c => c.id)).all<{ session_id: string; scanned: number | null }>()).results;

    if (!enrollments.length) {
      throw deviceIssue("student_not_enrolled", 422, "The MSSV is not enrolled in any class open in this room.");
    }

    const enrolledMap = new Map(enrollments.map(e => [e.session_id, e.scanned]));
    const matched = candidates.filter(c => enrolledMap.has(c.id));
    const target = matched.find(c => enrolledMap.get(c.id) === null) ?? matched[0];

    const roomWindow =
      "FROM sessions s JOIN camera_rooms r ON r.id=s.room_id " +
      "WHERE r.id=? AND r.token_hash=? AND s.id=? AND s.starts<=? " +
      "AND (s.closes_at IS NULL OR s.closes_at>?) AND (s.closed IS NULL OR s.closed>?)";
    const windowParams = [access.id, access.hash, target.id, time, time, time];
    const [, insert] = await db.batch([
      db.prepare(
        "UPDATE session_students SET scanned=?,received=?,status=?,device_event_id=? " +
        "WHERE session_id=? AND mssv=? AND scanned IS NULL AND EXISTS (SELECT 1 " + roomWindow + ") " +
        "AND NOT EXISTS (SELECT 1 FROM camera_scan_events WHERE room_id=? AND event_id=?)"
      ).bind(time, received, time >= target.late_at_ms ? "late" : "ontime", event_id, target.id, mssv, ...windowParams, access.id, event_id),
      db.prepare(
        "INSERT INTO camera_scan_events(room_id," + receiptInsertFields + ") " +
        "SELECT ?,?,m.session_id,m.mssv,?,CASE WHEN m.device_event_id=? THEN 'recorded' ELSE 'already_recorded' END,m.status,m.scanned,m.received " +
        "FROM session_students m WHERE m.session_id=? AND m.mssv=? AND m.scanned IS NOT NULL AND EXISTS (SELECT 1 " +
        roomWindow + ") ON CONFLICT(room_id,event_id) DO NOTHING"
      ).bind(access.id, event_id, scanned_at_ms, event_id, target.id, mssv, ...windowParams),
    ]);

    const receipt = await findReceipt();
    if (receipt) return matchingReceipt(scan, receipt);
    if (!await db.prepare("SELECT id FROM camera_rooms WHERE id=? AND token_hash=?").bind(access.id, access.hash).first()) throw invalidToken();
    if (insert.meta.changes) throw new Error("Device receipt missing after insertion");
    throw deviceIssue("no_active_session", 409, "No scheduled class is open in this room at that time.");
  }

  // Legacy mode when an explicit session_id is supplied by older firmware.
  const session = await db.prepare(
    "SELECT s.id,s.starts AS opens_at_ms,s.late AS late_at_ms,s.closes_at AS closes_at_ms,s.closed AS closed_at_ms,a.assigned_at AS assigned_at_ms " +
    "FROM sessions s LEFT JOIN camera_room_sessions a ON a.session_id=s.id AND a.room_id=? " +
    "WHERE s.id=? AND (s.room_id=? OR a.room_id=?)"
  ).bind(access.id, session_id, access.id, access.id).first<{
    id: string;
    opens_at_ms: number;
    late_at_ms: number;
    closes_at_ms: number | null;
    closed_at_ms: number | null;
    assigned_at_ms: number | null;
  }>();
  if (!session) throw deviceIssue("wrong_session", 404, "This session is not assigned to the classroom.");
  const opensAt = session.assigned_at_ms !== null
    ? Math.max(session.opens_at_ms, session.assigned_at_ms)
    : session.opens_at_ms;
  if (
    time < opensAt ||
    (session.closes_at_ms !== null && time >= session.closes_at_ms) ||
    (session.closed_at_ms !== null && time >= session.closed_at_ms)
  ) {
    throw deviceIssue("outside_session", 409, "The scan timestamp is outside the classroom session.");
  }

  const roomWindow =
    "FROM sessions s JOIN camera_rooms r ON r.id=? LEFT JOIN camera_room_sessions a ON a.session_id=s.id AND a.room_id=r.id " +
    "WHERE r.token_hash=? AND s.id=? AND (s.room_id=r.id OR a.room_id=r.id) " +
    "AND s.starts<=? AND (a.assigned_at IS NULL OR a.assigned_at<=?) " +
    "AND (s.closes_at IS NULL OR s.closes_at>?) AND (s.closed IS NULL OR s.closed>?)";
  const windowParams = [access.id, access.hash, session_id, time, time, time, time];
  // The roster update and receipt are transactional. A competing webcam scan or device event can only win once.
  const [, insert] = await db.batch([
    db.prepare(
      "UPDATE session_students SET scanned=?,received=?,status=?,device_event_id=? " +
      "WHERE session_id=? AND mssv=? AND scanned IS NULL AND EXISTS (SELECT 1 " + roomWindow + ") " +
      "AND NOT EXISTS (SELECT 1 FROM camera_scan_events WHERE room_id=? AND event_id=?)"
    ).bind(time, received, time >= session.late_at_ms ? "late" : "ontime", event_id, session_id, mssv, ...windowParams, access.id, event_id),
    db.prepare(
      "INSERT INTO camera_scan_events(room_id," + receiptInsertFields + ") " +
      "SELECT ?,?,m.session_id,m.mssv,?,CASE WHEN m.device_event_id=? THEN 'recorded' ELSE 'already_recorded' END,m.status,m.scanned,m.received " +
      "FROM session_students m WHERE m.session_id=? AND m.mssv=? AND m.scanned IS NOT NULL AND EXISTS (SELECT 1 " +
      roomWindow + ") ON CONFLICT(room_id,event_id) DO NOTHING"
    ).bind(access.id, event_id, scanned_at_ms, event_id, session_id, mssv, ...windowParams),
  ]);

  const receipt = await findReceipt();
  if (receipt) return matchingReceipt(scan, receipt);
  if (!await db.prepare("SELECT id FROM camera_rooms WHERE id=? AND token_hash=?").bind(access.id, access.hash).first()) throw invalidToken();
  const member = await db.prepare("SELECT 1 FROM session_students WHERE session_id=? AND mssv=?").bind(session_id, mssv).first();
  if (!member) throw deviceIssue("student_not_enrolled", 422, "The MSSV is not enrolled in this session.");
  if (insert.meta.changes) throw new Error("Device receipt missing after insertion");
  throw deviceIssue("outside_session", 409, "The scan timestamp is outside the classroom session.");
}

export async function deviceScanBatch(
  db: D1Database,
  access: Access,
  body: Input,
  received: number,
  headerTelemetry?: DeviceTelemetry
) {
  const scans = body.scans;
  if (!Array.isArray(scans) || scans.length < 1 || scans.length > 20) {
    throw deviceIssue("invalid_batch", 400, "Provide a scans array containing between 1 and 20 items.");
  }

  const results: BatchResultItem[] = [];
  // Byte-identical repeats inside one batch (rapid duplicate events) reuse the first outcome without extra DB work.
  const seen = new Map<string, BatchResultItem>();
  for (const item of scans) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      const msg = "Provide a UUIDv4 event_id, MSSV string, Unix timestamp in milliseconds, and optional session_id.";
      results.push({
        event_id: "",
        http_status: 400,
        code: "invalid_scan",
        error: msg,
      });
      await recordCameraScanIssue(db, access.id, null, 400, "invalid_scan", msg, received).catch(() => {});
      continue;
    }
    const record = item as Input;
    const dupKey = typeof record.event_id === "string" ? JSON.stringify(record) : null;
    const dupHit = dupKey === null ? undefined : seen.get(dupKey);
    if (dupHit) { results.push(dupHit); continue; }
    const before = results.length;
    try {
      const receipt = await deviceScan(db, access, record, received);
      results.push({
        event_id: receipt.event_id,
        http_status: 200,
        outcome: receipt.outcome,
        status: receipt.status,
        session_id: receipt.session_id,
        course_code: receipt.course_code,
        attendance_scanned_at_ms: receipt.attendance_scanned_at_ms,
        received_at_ms: receipt.received_at_ms,
      });
    } catch (err) {
      if (err instanceof RequestIssue) {
        if (err.status === 401) throw err;
        const errCode = (err.extra as { code?: string })?.code || "invalid_scan";
        results.push({
          event_id: typeof record.event_id === "string" ? record.event_id : "",
          http_status: err.status,
          code: errCode,
          error: err.message,
        });
        await recordCameraScanIssue(db, access.id, record, err.status, errCode, err.message, received).catch(() => {});
      } else {
        throw err;
      }
    }
    if (dupKey !== null && results.length > before) seen.set(dupKey, results[results.length - 1]);
  }

  const bodyPending = parseNonNegInt(body.pending_after);
  const bodyReview = parseNonNegInt(body.review_count);
  await recordDeviceTelemetry(
    db,
    access.id,
    received,
    bodyPending ?? headerTelemetry?.pendingCount ?? null,
    bodyReview ?? headerTelemetry?.reviewCount ?? null
  );
  return {
    server_time_ms: received,
    ...(access.reviewClearedAt !== null ? { review_cleared_at_ms: access.reviewClearedAt } : {}),
    results,
  };
}
