import type { Course, Session, SessionHours, Student, Member, Snapshot, RoomSummary, CameraSyncInfo } from "./attendance-types";
import { effectiveClose, phase, computeCameraSync, isCameraOnline } from "./clock";
import type { CameraRoomSyncFields } from "./clock";
import { validateRoster, resolveQr, cleanMssv, validMssv } from "./roster";

export class RequestIssue extends Error {
  constructor(message: string, public status = 400, public extra: object = {}) { super(message); }
}
const studentFields = 'mssv, name, student_group AS "group"';
const memberFields = studentFields + ", scanned, received, status";
const MAX_MS = 8640000000000000;
const WEEK_MS = 7 * 86400000;

function rosterInserts(db: D1Database, courseId: string, rows: Student[]) {
  const inserts: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += 20) {
    const group = rows.slice(i,i+20);
    const values = group.map(() => "(?,?,?,?)").join(",");
    inserts.push(db.prepare("INSERT INTO students(course_id,mssv,name,student_group) VALUES "+values+" ON CONFLICT(course_id,mssv) DO NOTHING")
      .bind(...group.flatMap(s => [courseId,s.mssv,s.name,s.group])));
  }
  return inserts;
}

function copyRoster(db: D1Database, courseId: string, now: number) {
  return db.prepare(
    "INSERT INTO session_students(session_id,mssv,name,student_group) " +
    "SELECT b.id,s.mssv,s.name,s.student_group FROM sessions b JOIN students s ON s.course_id=b.course_id " +
    "WHERE b.course_id=? AND b.closed IS NULL AND (b.closes_at IS NULL OR b.closes_at>?) " +
    "ON CONFLICT(session_id,mssv) DO NOTHING"
  ).bind(courseId, now);
}

function copyRosterForSession(db: D1Database, courseId: string, sessionId: string) {
  return db.prepare(
    "INSERT INTO session_students(session_id,mssv,name,student_group) " +
    "SELECT b.id,s.mssv,s.name,s.student_group FROM sessions b JOIN students s ON s.course_id=b.course_id " +
    "WHERE b.id=? AND s.course_id=? ON CONFLICT(session_id,mssv) DO NOTHING"
  ).bind(sessionId, courseId);
}

type ParsedSchedule = {
  starts: number;
  late: number;
  closesAt: number | null;
  roomId: string | null;
  repeatWeeks: number;
};

type PlannedSession = {
  id: string;
  starts: number;
  late: number;
  closesAt: number | null;
  roomId: string | null;
  seriesId: string | null;
};

function schedule(hours: unknown): ParsedSchedule {
  const t = hours as SessionHours | null;
  if (!t || typeof t !== "object" || !Number.isSafeInteger(t.starts) || !Number.isSafeInteger(t.late) ||
      t.starts <= 0 || t.late < t.starts || t.late >= MAX_MS) {
    throw new RequestIssue("Giờ tính muộn phải bằng hoặc sau giờ mở buổi.");
  }
  let closesAt: number | null = null;
  if (t.closesAt !== undefined && t.closesAt !== null) {
    if (typeof t.closesAt !== "number" || !Number.isSafeInteger(t.closesAt) ||
        t.closesAt <= t.starts || t.closesAt < t.late || t.closesAt >= MAX_MS) {
      throw new RequestIssue("Giờ tự động đóng phải sau giờ mở buổi và không trước giờ tính muộn.");
    }
    closesAt = t.closesAt;
  }
  let roomId: string | null = null;
  if (t.roomId !== undefined && t.roomId !== null) {
    if (typeof t.roomId !== "string") throw new RequestIssue("Phòng học không hợp lệ.");
    const trimmed = t.roomId.trim();
    roomId = trimmed ? trimmed : null;
  }
  let repeatWeeks = 1;
  if (t.repeatWeeks !== undefined && t.repeatWeeks !== null) {
    if (typeof t.repeatWeeks !== "number" || !Number.isSafeInteger(t.repeatWeeks) || t.repeatWeeks < 1 || t.repeatWeeks > 20) {
      throw new RequestIssue("Số tuần lặp lại phải từ 1 đến 20.");
    }
    repeatWeeks = t.repeatWeeks;
  }
  const lastOffset = (repeatWeeks - 1) * WEEK_MS;
  if (t.late + lastOffset >= MAX_MS || (closesAt !== null && closesAt + lastOffset >= MAX_MS)) {
    throw new RequestIssue("Thời gian buổi học không hợp lệ.");
  }
  return { starts: t.starts, late: t.late, closesAt, roomId, repeatWeeks };
}

function buildSeries(parsed: ParsedSchedule): PlannedSession[] {
  const seriesId = parsed.repeatWeeks > 1 ? crypto.randomUUID() : null;
  const items: PlannedSession[] = [];
  for (let i = 0; i < parsed.repeatWeeks; i++) {
    const offset = i * WEEK_MS;
    items.push({
      id: crypto.randomUUID(),
      starts: parsed.starts + offset,
      late: parsed.late + offset,
      closesAt: parsed.closesAt !== null ? parsed.closesAt + offset : null,
      roomId: parsed.roomId,
      seriesId,
    });
  }
  return items;
}

function intervalsOverlap(aStart: number, aEnd: number | null, bStart: number, bEnd: number | null) {
  return aStart < (bEnd ?? Infinity) && bStart < (aEnd ?? Infinity);
}

function checkPlannedOverlap(planned: { starts: number; closesAt: number | null }[]) {
  for (let i = 0; i < planned.length; i++) {
    for (let j = i + 1; j < planned.length; j++) {
      if (intervalsOverlap(planned[i].starts, planned[i].closesAt, planned[j].starts, planned[j].closesAt)) {
        throw new RequestIssue("Các buổi học trong chuỗi lặp lại bị trùng khung giờ. Hãy đặt giờ tự đóng ngắn hơn 7 ngày.", 409);
      }
    }
  }
}

async function checkCourseOverlap(
  db: D1Database,
  courseId: string,
  planned: { starts: number; closesAt: number | null }[],
  excludeSessionId?: string
) {
  checkPlannedOverlap(planned);
  const existing = (await db.prepare(
    'SELECT id,starts,closes_at AS "closesAt",closed FROM sessions WHERE course_id=? AND closed IS NULL'
  ).bind(courseId).all<{ id: string; starts: number; closesAt: number | null; closed: number | null }>()).results;
  for (const item of planned) {
    for (const other of existing) {
      if (excludeSessionId && other.id === excludeSessionId) continue;
      if (intervalsOverlap(item.starts, item.closesAt, other.starts, effectiveClose(other))) {
        throw new RequestIssue("Khung giờ buổi học bị trùng với một buổi chưa đóng khác của lớp này.", 409);
      }
    }
  }
}

async function ensureRoom(db: D1Database, roomId: string | null) {
  if (!roomId) return;
  if (!await db.prepare("SELECT id FROM camera_rooms WHERE id=?").bind(roomId).first()) {
    throw new RequestIssue("Không tìm thấy phòng học.", 404);
  }
}

function insertSession(db: D1Database, courseId: string, t: PlannedSession) {
  return db.prepare(
    "INSERT INTO sessions(id,course_id,starts,late,closes_at,room_id,series_id) VALUES(?,?,?,?,?,?,?)"
  ).bind(t.id, courseId, t.starts, t.late, t.closesAt, t.roomId, t.seriesId);
}

async function owned(db: D1Database, owner: string, id: string) {
  if (!id || !await db.prepare("SELECT id FROM courses WHERE id=? AND owner=?").bind(id,owner).first()) throw new RequestIssue("Không tìm thấy lớp học này.",404);
}

export async function snapshot(db: D1Database, owner: string, wantedCourse: string|null, wantedSession: string|null): Promise<Snapshot> {
  const now = Date.now();
  const courseQuery = db.prepare("SELECT c.id,c.code,c.title,c.sample,c.created,(SELECT COUNT(*) FROM students s WHERE s.course_id=c.id) AS size FROM courses c WHERE owner=? ORDER BY c.sample,c.created DESC").bind(owner);
  const courses = (await courseQuery.all<Course>()).results;
  const roomRows = (await db.prepare(
    'SELECT id,label,token_issued AS "issuedAt",revision,' +
    'last_seen_at AS "lastSeenAt",last_clean_at AS "lastCleanAt",' +
    'pending_count AS "pendingCount",review_count AS "reviewCount" ' +
    'FROM camera_rooms ORDER BY LOWER(label),id'
  ).all<Omit<RoomSummary, "online">>()).results;
  const rooms: RoomSummary[] = roomRows.map(r => ({
    ...r,
    online: isCameraOnline(r, now),
  }));
  if (!courses.length) {
    return { courses: [], sessions: [], rooms, courseId: null, sessionId: null, students: [], members: [], now };
  }
  const sessionRows = (await db.prepare(
    'SELECT b.id,b.course_id AS "courseId",b.starts,b.late,b.closes_at AS "closesAt",b.closed,' +
    'b.room_id AS "roomId",r.label AS "roomLabel",b.series_id AS "seriesId",' +
    'b.close_cache_flagged AS "closeCacheFlagged",' +
    'COUNT(m.mssv) AS size,COUNT(m.scanned) AS present ' +
    'FROM sessions b JOIN courses c ON c.id=b.course_id ' +
    'LEFT JOIN camera_rooms r ON r.id=b.room_id ' +
    'LEFT JOIN session_students m ON m.session_id=b.id ' +
    'WHERE c.owner=? GROUP BY b.id,r.id,r.label ' +
    'ORDER BY (b.closed IS NULL) DESC,b.starts DESC,b.id DESC'
  ).bind(owner).all<Omit<Session, "cameraSync" | "closeCacheFlagged"> & { closeCacheFlagged: number | boolean }>()).results;
  const roomById = new Map(rooms.map(r => [r.id, r]));
  const sessions: Session[] = sessionRows.map(s => {
    const room = s.roomId ? (roomById.get(s.roomId) ?? null) : null;
    return {
      ...s,
      closeCacheFlagged: Boolean(s.closeCacheFlagged),
      cameraSync: computeCameraSync(room, s, now),
    };
  });
  const chosenSession = wantedSession ? sessions.find(v => v.id===wantedSession) : null;
  const course = courses.find(c => c.id === (chosenSession?.courseId || wantedCourse)) || courses[0];
  let session = chosenSession ?? null;
  if (!session) {
    const courseSessions = sessions.filter(s => s.courseId === course.id);
    const open = courseSessions.filter(s => phase(s, now) === "open").sort((a, b) => a.starts - b.starts || a.id.localeCompare(b.id));
    const scheduled = courseSessions.filter(s => phase(s, now) === "scheduled").sort((a, b) => a.starts - b.starts || a.id.localeCompare(b.id));
    const closed = courseSessions.filter(s => phase(s, now) === "closed").sort((a, b) => b.starts - a.starts || b.id.localeCompare(a.id));
    session = open[0] ?? scheduled[0] ?? closed[0] ?? null;
  }
  const students = (await db.prepare("SELECT "+studentFields+" FROM students WHERE course_id=? ORDER BY mssv").bind(course.id).all<Student>()).results;
  const members = session ? (await db.prepare("SELECT "+memberFields+" FROM session_students WHERE session_id=? ORDER BY (scanned IS NULL),scanned DESC,mssv").bind(session.id).all<Member>()).results : [];
  return { courses,sessions,rooms,courseId:course.id,sessionId:session?.id??null,students,members,now };
}

function parseRows(rows: unknown) {
  try { return validateRoster(rows); } catch (e) { throw new RequestIssue((e as Error).message); }
}
type Action = { action?:string; courseId?:string; sessionId?:string; code?:string; title?:string; mssv?:unknown; students?:unknown; hours?:unknown; raw?:unknown; scanned?:unknown; force?:unknown };

export async function change(db: D1Database, owner: string, input: Action, received: number) {
  if (input.action === "create") {
    const code=String(input.code||"").trim().toUpperCase(), title=String(input.title||"").trim();
    if (!code || code.length>32 || title.length>120) throw new RequestIssue("Nhập mã lớp từ 1–32 ký tự và tên lớp tối đa 120 ký tự.");
    const students = parseRows(input.students ?? []), id=crypto.randomUUID();
    let planned: PlannedSession[] = [];
    if (input.hours) {
      const parsed = schedule(input.hours);
      await ensureRoom(db, parsed.roomId);
      planned = buildSeries(parsed);
      checkPlannedOverlap(planned);
    }
    const statements: D1PreparedStatement[] = [
      db.prepare("INSERT INTO courses(id,owner,code,title,sample,created) VALUES(?,?,?,?,0,?)").bind(id,owner,code,title,received),
      ...rosterInserts(db,id,students),
      ...planned.flatMap(item => [insertSession(db, id, item), copyRosterForSession(db, id, item.id)]),
    ];
    try { await db.batch(statements); }
    catch(e) { if (String(e).includes("UNIQUE constraint") || (e as { code?: string })?.code === "23505") throw new RequestIssue("Bạn đã tạo một lớp có mã này.",409); throw e; }
    const sessionIds = planned.map(p => p.id);
    return { courseId:id, sessionId:sessionIds[0] ?? null, sessionIds, count:students.length };
  }
  if (input.action==="import" || input.action==="open") {
    const id=String(input.courseId||""); await owned(db,owner,id);
    if (input.action === "import") {
      const rows=parseRows(input.students);
      if (!rows.length) throw new RequestIssue("Chưa có sinh viên để nhập.");
      const result = await db.batch([...rosterInserts(db,id,rows),copyRoster(db,id,received)]);
      return { courseId:id, count:result.slice(0,-1).reduce((sum,r)=>sum+r.meta.changes,0) };
    }
    const parsed = schedule(input.hours);
    await ensureRoom(db, parsed.roomId);
    const planned = buildSeries(parsed);
    await checkCourseOverlap(db, id, planned);
    await db.batch(planned.flatMap(item => [insertSession(db, id, item), copyRosterForSession(db, id, item.id)]));
    const sessionIds = planned.map(p => p.id);
    return { courseId:id, sessionId:sessionIds[0], sessionIds };
  }
  if (input.action==="update_course") {
    const id=String(input.courseId||""); await owned(db,owner,id);
    const code=String(input.code||"").trim().toUpperCase(), title=String(input.title||"").trim();
    if (!code || code.length>32 || title.length>120) throw new RequestIssue("Nhập mã lớp từ 1–32 ký tự và tên lớp tối đa 120 ký tự.");
    try {
      await db.prepare("UPDATE courses SET code=?,title=? WHERE id=? AND owner=?").bind(code,title,id,owner).run();
    } catch (e) {
      if (String(e).includes("UNIQUE constraint") || (e as { code?: string })?.code === "23505") throw new RequestIssue("Bạn đã có một lớp với mã này.",409);
      throw e;
    }
    return { courseId:id };
  }
  if (input.action==="delete_course") {
    const id=String(input.courseId||""); await owned(db,owner,id);
    await db.batch([
      db.prepare("DELETE FROM camera_scan_events WHERE session_id IN (SELECT id FROM sessions WHERE course_id=?)").bind(id),
      db.prepare("DELETE FROM camera_room_sessions WHERE session_id IN (SELECT id FROM sessions WHERE course_id=?)").bind(id),
      db.prepare("DELETE FROM session_students WHERE session_id IN (SELECT id FROM sessions WHERE course_id=?)").bind(id),
      db.prepare("DELETE FROM sessions WHERE course_id=?").bind(id),
      db.prepare("DELETE FROM students WHERE course_id=?").bind(id),
      db.prepare("DELETE FROM courses WHERE id=? AND owner=?").bind(id,owner),
    ]);
    return { deleted:id };
  }
  if (input.action==="delete_student") {
    const id=String(input.courseId||""); await owned(db,owner,id);
    const mssv=cleanMssv(input.mssv);
    if (!validMssv(mssv)) throw new RequestIssue("MSSV không hợp lệ.");
    await db.batch([
      db.prepare("DELETE FROM session_students WHERE mssv=? AND scanned IS NULL AND session_id IN (SELECT id FROM sessions WHERE course_id=? AND closed IS NULL)").bind(mssv,id),
      db.prepare("DELETE FROM students WHERE course_id=? AND mssv=?").bind(id,mssv),
    ]);
    return { courseId:id, deletedMssv:mssv };
  }
  const sessionId=String(input.sessionId||"");
  const session=await db.prepare(
    'SELECT b.id,b.starts,b.late,b.closes_at AS "closesAt",b.closed,b.room_id AS "roomId",b.course_id AS "courseId" ' +
    'FROM sessions b JOIN courses c ON c.id=b.course_id WHERE b.id=? AND c.owner=?'
  ).bind(sessionId,owner).first<{ id: string; starts: number; late: number; closesAt: number | null; closed: number | null; roomId: string | null; courseId: string }>();
  if (!session) throw new RequestIssue("Không tìm thấy buổi điểm danh.",404);
  if (input.action==="delete_session") {
    await db.batch([
      db.prepare("DELETE FROM camera_scan_events WHERE session_id=?").bind(sessionId),
      db.prepare("DELETE FROM camera_room_sessions WHERE session_id=?").bind(sessionId),
      db.prepare("DELETE FROM session_students WHERE session_id=?").bind(sessionId),
      db.prepare("DELETE FROM sessions WHERE id=?").bind(sessionId),
    ]);
    return { courseId:session.courseId, deleted:sessionId };
  }
  if (input.action==="update_session") {
    if (session.closed !== null) throw new RequestIssue("Buổi học đã đóng, không thể chỉnh sửa.", 409);
    const parsed = schedule(input.hours);
    await ensureRoom(db, parsed.roomId);
    await checkCourseOverlap(db, session.courseId, [{ starts: parsed.starts, closesAt: parsed.closesAt }], sessionId);
    const [, updated] = await db.batch([
      db.prepare("DELETE FROM camera_room_sessions WHERE session_id=?").bind(sessionId),
      db.prepare("UPDATE sessions SET starts=?,late=?,closes_at=?,room_id=? WHERE id=? AND closed IS NULL")
        .bind(parsed.starts, parsed.late, parsed.closesAt, parsed.roomId, sessionId),
    ]);
    if (!updated.meta.changes) throw new RequestIssue("Buổi học đã đóng, không thể chỉnh sửa.", 409);
    return { courseId:session.courseId, sessionId };
  }
  if (input.action==="close") {
    let cameraSync: CameraSyncInfo | null = null;
    if (session.roomId) {
      const room = await db.prepare(
        'SELECT token_issued AS "issuedAt",last_seen_at AS "lastSeenAt",last_clean_at AS "lastCleanAt",' +
        'pending_count AS "pendingCount",review_count AS "reviewCount" FROM camera_rooms WHERE id=?'
      ).bind(session.roomId).first<CameraRoomSyncFields>();
      cameraSync = computeCameraSync(room, session, received);
    }
    if (cameraSync?.flagged && !Boolean(input.force)) {
      throw new RequestIssue("Camera phòng học chưa xác nhận đồng bộ sạch bộ nhớ đệm.", 409, {
        code: "cache_not_clean",
        cameraSync,
      });
    }
    const flagged = Boolean(cameraSync?.flagged);
    await db.prepare("UPDATE sessions SET closed=?,close_cache_flagged=? WHERE id=? AND closed IS NULL")
      .bind(received, flagged ? 1 : 0, sessionId).run();
    return { courseId:session.courseId, sessionId, cacheFlagged:flagged, cameraSync };
  }
  if (input.action!=="scan") throw new RequestIssue("Thao tác không hợp lệ.");
  if (session.closed!==null || (session.closesAt!==null && received>=session.closesAt)) throw new RequestIssue("Buổi học đã đóng.",409);
  if (received<session.starts) throw new RequestIssue("Chưa tới giờ mở buổi điểm danh.",409);
  const scanned=input.scanned;
  if (typeof scanned!=="number" || !Number.isSafeInteger(scanned) || scanned>received+2000 || scanned<received-120000)
    throw new RequestIssue("Thời điểm quét đã quá cũ hoặc đồng hồ chưa đồng bộ. Hãy tải lại trang và quét lại.");
  const at=Math.min(scanned,received);
  if (at<session.starts) throw new RequestIssue("Mã được quét trước giờ mở buổi.",409);
  if (session.closesAt!==null && at>=session.closesAt) throw new RequestIssue("Buổi học đã đóng.",409);
  const roster=(await db.prepare("SELECT mssv FROM session_students WHERE session_id=?").bind(sessionId).all<{mssv:string}>()).results;
  const id=resolveQr(typeof input.raw==="string"?input.raw:"",roster.map(r=>r.mssv));
  if (!id) throw new RequestIssue("Mã QR không khớp với một MSSV trong danh sách buổi học.",422);
  // The conditional write is the single admission point for simultaneous or retried scans.
  const result=await db.prepare(
    "UPDATE session_students SET scanned=?,received=?,status=? " +
    "WHERE session_id=? AND mssv=? AND scanned IS NULL " +
    "AND EXISTS (SELECT 1 FROM sessions WHERE id=? AND closed IS NULL AND starts<=? AND (closes_at IS NULL OR closes_at>?))"
  ).bind(at,received,at>=session.late?"late":"ontime",sessionId,id,sessionId,at,received).run();
  const member=await db.prepare("SELECT "+memberFields+" FROM session_students WHERE session_id=? AND mssv=?").bind(sessionId,id).first<Member>();
  if (!result.meta.changes) {
    if (member?.scanned!=null) throw new RequestIssue("Sinh viên đã điểm danh trong buổi này.",409,{kind:"duplicate",member});
    throw new RequestIssue("Buổi học đã đóng.",409);
  }
  return {member};
}
