import { RequestIssue } from "./attendance-server";
import { cleanMssv, validMssv } from "./roster";

export const deviceBasePath = "/api/v1/device";
const maxDelayMs = 24 * 60 * 60 * 1000;
const futureToleranceMs = 2000;

export type CameraRoom = {
  id: string;
  label: string;
  issuedAt: number | null;
  revision: number;
  sessionId: string | null;
};
type DeviceSession = {
  id: string;
  course_code: string;
  opens_at_ms: number;
  late_at_ms: number;
  closed_at_ms: number | null;
  assigned_at_ms: number;
};
type Scan = { event_id: string; session_id: string; mssv: string; scanned_at_ms: number };
type Receipt = Scan & {
  outcome: "recorded" | "already_recorded";
  status: "ontime" | "late";
  attendance_scanned_at_ms: number;
  received_at_ms: number;
};
type Access = { id: string; hash: string };
type Input = Record<string, unknown>;

async function tokenHash(token: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function deviceIssue(code: string, status: number, message: string) {
  return new RequestIssue(message, status, { code });
}

export async function cameraRooms(db: D1Database, owner: string) {
  const { results } = await db.prepare(
    'SELECT r.id,r.label,r.token_issued AS "issuedAt",r.revision,' +
    '(SELECT s.id FROM camera_room_sessions a JOIN sessions s ON s.id=a.session_id WHERE a.room_id=r.id AND s.closed IS NULL) AS "sessionId" ' +
    "FROM camera_rooms r WHERE r.owner=? ORDER BY LOWER(r.label),r.id"
  ).bind(owner).all<CameraRoom>();
  return { rooms: results };
}

export async function changeCameraRoom(db: D1Database, owner: string, body: Input, now: number) {
  if (body.action === "create") {
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label || label.length > 80) throw new RequestIssue("Nhập tên phòng dài từ 1–80 ký tự.");
    const id = crypto.randomUUID();
    const result = await db.prepare("INSERT INTO camera_rooms(id,owner,label) VALUES(?,?,?) ON CONFLICT(owner,label) DO NOTHING")
      .bind(id, owner, label).run();
    if (!result.meta.changes) throw new RequestIssue("Tên phòng này đã có.", 409);
    return { roomId: id };
  }

  const id = typeof body.roomId === "string" ? body.roomId : "";
  if (!await db.prepare("SELECT id FROM camera_rooms WHERE id=? AND owner=?").bind(id, owner).first()) {
    throw new RequestIssue("Không tìm thấy phòng học.", 404);
  }

  if (body.action === "assign") {
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    // A closed assignment stays available for validating scans queued while that session was open.
    const result = await db.prepare(
      "INSERT INTO camera_room_sessions(session_id,room_id,assigned_at) " +
      "SELECT s.id,r.id,? FROM sessions s JOIN courses c ON c.id=s.course_id " +
      "JOIN camera_rooms r ON r.owner=c.owner WHERE s.id=? AND r.id=? AND r.owner=? AND s.closed IS NULL " +
      "AND NOT EXISTS (SELECT 1 FROM camera_room_sessions a JOIN sessions other ON other.id=a.session_id " +
      "WHERE a.room_id=r.id AND other.closed IS NULL) ON CONFLICT(session_id) DO NOTHING"
    ).bind(now, sessionId, id, owner).run();
    if (!result.meta.changes) {
      throw new RequestIssue("Buổi học đã đóng, đã có phòng hoặc phòng đang được dùng cho buổi khác.", 409);
    }
    return { roomId: id, sessionId };
  }

  if (body.action !== "issue" && body.action !== "revoke") throw new RequestIssue("Thao tác không hợp lệ.");
  if (typeof body.revision !== "number" || !Number.isSafeInteger(body.revision)) {
    throw new RequestIssue("Hãy tải lại danh sách phòng.");
  }
  const token = body.action === "issue"
    ? "lqr_cam_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("")
    : null;
  const hash = token ? await tokenHash(token) : null;
  const result = await db.prepare(
    "UPDATE camera_rooms SET token_hash=?,token_issued=?,revision=revision+1 WHERE id=? AND owner=? AND revision=?"
  ).bind(hash, token ? now : null, id, owner, body.revision).run();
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
  const room = await db.prepare("SELECT id FROM camera_rooms WHERE token_hash=?").bind(hash).first<{ id: string }>();
  if (!room) throw invalidToken();
  return { id: room.id, hash };
}

export async function deviceSession(db: D1Database, access: Access, now: number) {
  const room = await db.prepare(
    "SELECT r.id,r.label,s.id AS session_id,c.code AS course_code,s.starts AS opens_at_ms," +
    "s.late AS late_at_ms,a.assigned_at AS assigned_at_ms FROM camera_rooms r " +
    "LEFT JOIN (camera_room_sessions a JOIN sessions s ON s.id=a.session_id AND s.closed IS NULL " +
    "JOIN courses c ON c.id=s.course_id) ON a.room_id=r.id WHERE r.id=? AND r.token_hash=?"
  ).bind(access.id, access.hash).first<Omit<DeviceSession, "id" | "closed_at_ms"> & { id: string; label: string; session_id: string | null }>();
  if (!room) throw invalidToken();
  return {
    room: { id: room.id, label: room.label },
    server_time_ms: now,
    max_delay_ms: maxDelayMs,
    session: room.session_id === null ? null : {
      id: room.session_id,
      course_code: room.course_code,
      opens_at_ms: Math.max(room.opens_at_ms, room.assigned_at_ms),
      late_at_ms: room.late_at_ms,
      state: now < Math.max(room.opens_at_ms, room.assigned_at_ms) ? "scheduled" : "open",
    },
  };
}

function parseScan(body: Input): Scan {
  const { event_id, session_id, mssv, scanned_at_ms } = body;
  const student = typeof mssv === "string" ? cleanMssv(mssv) : "";
  if (typeof event_id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(event_id) ||
    typeof session_id !== "string" || !session_id || session_id.length > 128 ||
    !validMssv(student) || typeof scanned_at_ms !== "number" || !Number.isSafeInteger(scanned_at_ms) || scanned_at_ms <= 0) {
    throw deviceIssue("invalid_scan", 400, "Provide a UUIDv4 event_id, session_id, MSSV string and Unix timestamp in milliseconds.");
  }
  return { event_id: event_id.toLowerCase(), session_id, mssv: student, scanned_at_ms };
}

function matchingReceipt(scan: Scan, receipt: Receipt) {
  if (scan.session_id !== receipt.session_id || scan.mssv !== receipt.mssv || scan.scanned_at_ms !== receipt.scanned_at_ms) {
    throw deviceIssue("event_conflict", 409, "This event_id is already associated with a different scan.");
  }
  return receipt;
}

const receiptFields = "event_id,session_id,mssv,scanned_at_ms,outcome,status,attendance_scanned_at_ms,received_at_ms";

export async function deviceScan(db: D1Database, access: Access, body: Input, received: number) {
  const scan = parseScan(body);
  const { event_id, session_id, mssv, scanned_at_ms } = scan;
  const findReceipt = () => db.prepare(
    "SELECT " + receiptFields + " FROM camera_scan_events WHERE room_id=? AND event_id=? " +
    "AND EXISTS (SELECT 1 FROM camera_rooms WHERE id=? AND token_hash=?)"
  ).bind(access.id, event_id, access.id, access.hash).first<Receipt>();
  const previous = await findReceipt();
  if (previous) return matchingReceipt(scan, previous);
  if (scanned_at_ms > received + futureToleranceMs) throw deviceIssue("clock_ahead", 422, "Synchronize the device clock.");
  if (scanned_at_ms < received - maxDelayMs) throw deviceIssue("scan_expired", 422, "The scan is older than 24 hours.");
  const time = Math.min(scanned_at_ms, received);

  const session = await db.prepare(
    "SELECT s.id,s.starts AS opens_at_ms,s.late AS late_at_ms,s.closed AS closed_at_ms,a.assigned_at AS assigned_at_ms " +
    "FROM camera_room_sessions a JOIN sessions s ON s.id=a.session_id WHERE a.room_id=? AND a.session_id=?"
  ).bind(access.id, session_id).first<Omit<DeviceSession, "course_code">>();
  if (!session) throw deviceIssue("wrong_session", 404, "This session is not assigned to the classroom.");
  if (time < Math.max(session.opens_at_ms, session.assigned_at_ms) || (session.closed_at_ms !== null && time >= session.closed_at_ms)) {
    throw deviceIssue("outside_session", 409, "The scan timestamp is outside the classroom session.");
  }

  const roomWindow =
    "FROM camera_room_sessions a JOIN sessions s ON s.id=a.session_id JOIN camera_rooms r ON r.id=a.room_id " +
    "WHERE r.id=? AND r.token_hash=? AND s.id=? AND s.starts<=? AND a.assigned_at<=? AND (s.closed IS NULL OR s.closed>?)";
  const windowParams = [access.id, access.hash, session_id, time, time, time];
  // The roster update and receipt are transactional. A competing webcam scan or device event can only win once.
  const [, insert] = await db.batch([
    db.prepare(
      "UPDATE session_students SET scanned=?,received=?,status=?,device_event_id=? " +
      "WHERE session_id=? AND mssv=? AND scanned IS NULL AND EXISTS (SELECT 1 " + roomWindow + ") " +
      "AND NOT EXISTS (SELECT 1 FROM camera_scan_events WHERE room_id=? AND event_id=?)"
    ).bind(time, received, time >= session.late_at_ms ? "late" : "ontime", event_id, session_id, mssv, ...windowParams, access.id, event_id),
    db.prepare(
      "INSERT INTO camera_scan_events(room_id," + receiptFields + ") " +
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
