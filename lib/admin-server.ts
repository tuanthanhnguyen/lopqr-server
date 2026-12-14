import type { AccountSession } from "./accounts";
import { createPasswordDigest, parseAdminUsernames } from "./accounts";
import { RequestIssue } from "./attendance-server";
import type { UserRole } from "./attendance-types";
import { deleteRoomData } from "./camera-device";
import { effectiveClose, isCameraOnline } from "./clock";

export type AdminAccountRow = {
  username: string;
  role: UserRole;
  isEnvAdmin: boolean;
  createdAt: number | null;
  courseCount: number;
  sessionCount: number;
  roomCount: number;
  activeLogins: number;
};

export type AdminCourseRow = {
  id: string;
  code: string;
  title: string;
  sample: boolean;
  ownerUsername: string | null;
  studentCount: number;
  sessionCount: number;
  created: number;
};

export type AdminRoomRow = {
  id: string;
  label: string;
  ownerUsername: string | null;
  issuedAt: number | null;
  revision: number;
  online: boolean;
  lastSeenAt: number | null;
  lastCleanAt: number | null;
  pendingCount: number | null;
  reviewCount: number | null;
  totalSessions: number;
  activeSessions: number;
};

export type AdminSessionRow = {
  id: string;
  courseId: string;
  courseCode: string;
  ownerUsername: string | null;
  roomLabel: string | null;
  starts: number;
  late: number;
  closesAt: number | null;
  closed: number | null;
  size: number;
  present: number;
  closeCacheFlagged: boolean;
};

export type AdminOverview = {
  stats: {
    accounts: number;
    admins: number;
    courses: number;
    sampleCourses: number;
    sessions: number;
    activeSessions: number;
    rooms: number;
    pairedRooms: number;
    totalScans: number;
    activeLoginSessions: number;
  };
  accounts: AdminAccountRow[];
  courses: AdminCourseRow[];
  rooms: AdminRoomRow[];
  sessions: AdminSessionRow[];
  now: number;
};

type AccountRowRaw = {
  username: string;
  owner: string;
  role: string;
  createdAt: number | null;
  courseCount: number;
  sessionCount: number;
  roomCount: number;
  activeLogins: number;
};

function cleanUsername(raw: unknown) {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

async function listEffectiveAdmins(db: D1Database, envAdmins: Set<string>) {
  const rows = (await db.prepare("SELECT username, role FROM instructor_accounts").all<{ username: string; role: string }>()).results;
  return rows.filter(r => envAdmins.has(r.username.toLowerCase()) || r.role === "admin");
}

export async function adminOverview(db: D1Database, now = Date.now(), adminEnv?: string): Promise<AdminOverview> {
  const envAdmins = parseAdminUsernames(adminEnv);

  const accountRows = (await db.prepare(
    'SELECT a.username, a.owner, a.role, a.created_at AS "createdAt",' +
    '(SELECT COUNT(*) FROM courses c WHERE c.owner = a.owner) AS "courseCount",' +
    '(SELECT COUNT(*) FROM sessions s JOIN courses c ON c.id = s.course_id WHERE c.owner = a.owner) AS "sessionCount",' +
    '(SELECT COUNT(*) FROM camera_rooms r WHERE r.owner = a.owner) AS "roomCount",' +
    '(SELECT COUNT(*) FROM login_sessions l WHERE l.owner = a.owner AND l.expires > ?) AS "activeLogins" ' +
    "FROM instructor_accounts a ORDER BY LOWER(a.username)"
  ).bind(now).all<AccountRowRaw>()).results;

  const accounts: AdminAccountRow[] = accountRows.map(r => {
    const isEnvAdmin = envAdmins.has(r.username.toLowerCase());
    const role: UserRole = isEnvAdmin || r.role === "admin" ? "admin" : "instructor";
    return {
      username: r.username,
      role,
      isEnvAdmin,
      createdAt: r.createdAt,
      courseCount: r.courseCount,
      sessionCount: r.sessionCount,
      roomCount: r.roomCount,
      activeLogins: r.activeLogins,
    };
  });

  const courseRows = (await db.prepare(
    'SELECT c.id, c.code, c.title, c.sample, a.username AS "ownerUsername", c.created,' +
    '(SELECT COUNT(*) FROM students st WHERE st.course_id = c.id) AS "studentCount",' +
    '(SELECT COUNT(*) FROM sessions s WHERE s.course_id = c.id) AS "sessionCount" ' +
    "FROM courses c LEFT JOIN instructor_accounts a ON a.owner = c.owner " +
    "ORDER BY c.sample DESC, c.created DESC"
  ).all<{
    id: string;
    code: string;
    title: string;
    sample: number | boolean;
    ownerUsername: string | null;
    created: number;
    studentCount: number;
    sessionCount: number;
  }>()).results;

  const courses: AdminCourseRow[] = courseRows.map(c => ({
    ...c,
    sample: Boolean(c.sample),
  }));

  const roomRows = (await db.prepare(
    'SELECT r.id, r.label, a.username AS "ownerUsername", r.token_issued AS "issuedAt", r.revision,' +
    'r.last_seen_at AS "lastSeenAt", r.last_clean_at AS "lastCleanAt",' +
    'r.pending_count AS "pendingCount", r.review_count AS "reviewCount",' +
    '(SELECT COUNT(*) FROM sessions s WHERE s.room_id = r.id) AS "totalSessions",' +
    '(SELECT COUNT(*) FROM sessions s WHERE s.room_id = r.id AND s.closed IS NULL AND (s.closes_at IS NULL OR s.closes_at > ?)) AS "activeSessions" ' +
    "FROM camera_rooms r LEFT JOIN instructor_accounts a ON a.owner = r.owner " +
    "ORDER BY LOWER(r.label), r.id"
  ).bind(now).all<Omit<AdminRoomRow, "online">>()).results;

  const rooms: AdminRoomRow[] = roomRows.map(r => ({
    ...r,
    online: isCameraOnline(r, now),
  }));

  const sessionRows = (await db.prepare(
    'SELECT s.id, s.course_id AS "courseId", c.code AS "courseCode", a.username AS "ownerUsername",' +
    'r.label AS "roomLabel", s.starts, s.late, s.closes_at AS "closesAt", s.closed,' +
    's.close_cache_flagged AS "closeCacheFlagged",' +
    'COUNT(m.mssv) AS size, COUNT(m.scanned) AS present ' +
    "FROM sessions s JOIN courses c ON c.id = s.course_id " +
    "LEFT JOIN instructor_accounts a ON a.owner = c.owner " +
    "LEFT JOIN camera_rooms r ON r.id = s.room_id " +
    "LEFT JOIN session_students m ON m.session_id = s.id " +
    "GROUP BY s.id, c.code, a.username, r.label " +
    "ORDER BY s.starts DESC, s.id DESC"
  ).all<Omit<AdminSessionRow, "closeCacheFlagged"> & { closeCacheFlagged: number | boolean }>()).results;

  const sessions: AdminSessionRow[] = sessionRows.map(s => ({
    ...s,
    closeCacheFlagged: Boolean(s.closeCacheFlagged),
  }));

  const loginCountRow = await db.prepare(
    "SELECT COUNT(*) AS n FROM login_sessions WHERE expires > ?"
  ).bind(now).first<{ n: number }>();

  const activeSessions = sessions.filter(s => {
    const end = effectiveClose(s);
    return end === null || now < end;
  }).length;

  return {
    stats: {
      accounts: accounts.length,
      admins: accounts.filter(a => a.role === "admin").length,
      courses: courses.length,
      sampleCourses: courses.filter(c => c.sample).length,
      sessions: sessions.length,
      activeSessions,
      rooms: rooms.length,
      pairedRooms: rooms.filter(r => r.issuedAt !== null).length,
      totalScans: sessions.reduce((sum, s) => sum + s.present, 0),
      activeLoginSessions: loginCountRow?.n ?? 0,
    },
    accounts,
    courses,
    rooms,
    sessions,
    now,
  };
}

export async function adminAction(
  db: D1Database,
  actor: AccountSession,
  body: Record<string, unknown>,
  now: number,
  adminEnv?: string
) {
  const action = body.action;
  const envAdmins = parseAdminUsernames(adminEnv);

  if (action === "set_role") {
    const username = cleanUsername(body.username);
    const nextRole = body.role;
    if (!username || (nextRole !== "admin" && nextRole !== "instructor")) {
      throw new RequestIssue("Thông tin phân quyền không hợp lệ.");
    }
    const target = await db.prepare("SELECT username, role FROM instructor_accounts WHERE username=?")
      .bind(username).first<{ username: string; role: string }>();
    if (!target) throw new RequestIssue("Không tìm thấy tài khoản.", 404);
    if (username === actor.username.toLowerCase()) {
      throw new RequestIssue("Không thể tự thay đổi quyền của chính mình.");
    }
    if (nextRole === "instructor") {
      if (envAdmins.has(username)) {
        throw new RequestIssue("Tài khoản này được chỉ định làm quản trị viên qua biến môi trường.");
      }
      const effectiveAdmins = await listEffectiveAdmins(db, envAdmins);
      const isCurrentlyAdmin = effectiveAdmins.some(a => a.username.toLowerCase() === username);
      if (isCurrentlyAdmin && effectiveAdmins.length <= 1) {
        throw new RequestIssue("Hệ thống cần giữ lại ít nhất một quản trị viên.", 409);
      }
    }
    await db.prepare("UPDATE instructor_accounts SET role=? WHERE username=?").bind(nextRole, username).run();
    return { username, role: nextRole };
  }

  if (action === "reset_password") {
    const username = cleanUsername(body.username);
    const password = body.password;
    if (!username) throw new RequestIssue("Thiếu tên đăng nhập.");
    if (typeof password !== "string" || password.length < 12 || password.length > 128) {
      throw new RequestIssue("Mật khẩu mới cần từ 12 đến 128 ký tự.");
    }
    const target = await db.prepare("SELECT owner FROM instructor_accounts WHERE username=?")
      .bind(username).first<{ owner: string }>();
    if (!target) throw new RequestIssue("Không tìm thấy tài khoản.", 404);
    const { salt, hash } = await createPasswordDigest(password);
    await db.batch([
      db.prepare("UPDATE instructor_accounts SET salt=?, password_hash=? WHERE username=?").bind(salt, hash, username),
      db.prepare("DELETE FROM login_sessions WHERE owner=?").bind(target.owner),
    ]);
    return { username, reset: true };
  }

  if (action === "revoke_user_sessions") {
    const username = cleanUsername(body.username);
    const target = await db.prepare("SELECT owner FROM instructor_accounts WHERE username=?")
      .bind(username).first<{ owner: string }>();
    if (!target) throw new RequestIssue("Không tìm thấy tài khoản.", 404);
    const res = await db.prepare("DELETE FROM login_sessions WHERE owner=?").bind(target.owner).run();
    return { username, revokedSessions: res.meta.changes };
  }

  if (action === "delete_account") {
    const username = cleanUsername(body.username);
    if (!username) throw new RequestIssue("Thiếu tên đăng nhập.");
    if (username === actor.username.toLowerCase()) {
      throw new RequestIssue("Không thể tự xóa tài khoản đang đăng nhập.");
    }
    const target = await db.prepare("SELECT owner, role FROM instructor_accounts WHERE username=?")
      .bind(username).first<{ owner: string; role: string }>();
    if (!target) throw new RequestIssue("Không tìm thấy tài khoản.", 404);
    if (envAdmins.has(username)) {
      throw new RequestIssue("Không thể xóa tài khoản được cấp quyền qua biến môi trường.");
    }
    const effectiveAdmins = await listEffectiveAdmins(db, envAdmins);
    if (effectiveAdmins.some(a => a.username.toLowerCase() === username) && effectiveAdmins.length <= 1) {
      throw new RequestIssue("Hệ thống cần giữ lại ít nhất một quản trị viên.", 409);
    }
    await db.batch([
      db.prepare("DELETE FROM camera_scan_events WHERE session_id IN (SELECT s.id FROM sessions s JOIN courses c ON c.id=s.course_id WHERE c.owner=?)").bind(target.owner),
      db.prepare("DELETE FROM camera_room_sessions WHERE session_id IN (SELECT s.id FROM sessions s JOIN courses c ON c.id=s.course_id WHERE c.owner=?)").bind(target.owner),
      db.prepare("DELETE FROM session_students WHERE session_id IN (SELECT s.id FROM sessions s JOIN courses c ON c.id=s.course_id WHERE c.owner=?)").bind(target.owner),
      db.prepare("DELETE FROM sessions WHERE course_id IN (SELECT id FROM courses WHERE owner=?)").bind(target.owner),
      db.prepare("DELETE FROM students WHERE course_id IN (SELECT id FROM courses WHERE owner=?)").bind(target.owner),
      db.prepare("DELETE FROM courses WHERE owner=?").bind(target.owner),
      db.prepare("UPDATE camera_rooms SET owner=? WHERE owner=?").bind(actor.owner, target.owner),
      db.prepare("DELETE FROM login_sessions WHERE owner=?").bind(target.owner),
      db.prepare("DELETE FROM instructor_accounts WHERE username=?").bind(username),
    ]);
    return { deletedUsername: username };
  }

  if (action === "delete_course") {
    const courseId = typeof body.courseId === "string" ? body.courseId : "";
    if (!courseId || !await db.prepare("SELECT id FROM courses WHERE id=?").bind(courseId).first()) {
      throw new RequestIssue("Không tìm thấy lớp học.", 404);
    }
    await db.batch([
      db.prepare("DELETE FROM camera_scan_events WHERE session_id IN (SELECT id FROM sessions WHERE course_id=?)").bind(courseId),
      db.prepare("DELETE FROM camera_room_sessions WHERE session_id IN (SELECT id FROM sessions WHERE course_id=?)").bind(courseId),
      db.prepare("DELETE FROM session_students WHERE session_id IN (SELECT id FROM sessions WHERE course_id=?)").bind(courseId),
      db.prepare("DELETE FROM sessions WHERE course_id=?").bind(courseId),
      db.prepare("DELETE FROM students WHERE course_id=?").bind(courseId),
      db.prepare("DELETE FROM courses WHERE id=?").bind(courseId),
    ]);
    return { deletedCourse: courseId };
  }

  if (action === "delete_session") {
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    if (!sessionId || !await db.prepare("SELECT id FROM sessions WHERE id=?").bind(sessionId).first()) {
      throw new RequestIssue("Không tìm thấy buổi học.", 404);
    }
    await db.batch([
      db.prepare("DELETE FROM camera_scan_events WHERE session_id=?").bind(sessionId),
      db.prepare("DELETE FROM camera_room_sessions WHERE session_id=?").bind(sessionId),
      db.prepare("DELETE FROM session_students WHERE session_id=?").bind(sessionId),
      db.prepare("DELETE FROM sessions WHERE id=?").bind(sessionId),
    ]);
    return { deletedSession: sessionId };
  }

  if (action === "delete_room") {
    const roomId = typeof body.roomId === "string" ? body.roomId : "";
    if (!roomId || !await db.prepare("SELECT id FROM camera_rooms WHERE id=?").bind(roomId).first()) {
      throw new RequestIssue("Không tìm thấy phòng học.", 404);
    }
    return deleteRoomData(db, roomId);
  }

  if (action === "revoke_room_token") {
    const roomId = typeof body.roomId === "string" ? body.roomId : "";
    const [, res] = await db.batch([
      db.prepare("DELETE FROM camera_pairing_codes WHERE room_id=?").bind(roomId),
      db.prepare("UPDATE camera_rooms SET token_hash=NULL, token_issued=NULL, revision=revision+1 WHERE id=?").bind(roomId),
    ]);
    if (!res.meta.changes) throw new RequestIssue("Không tìm thấy phòng học.", 404);
    return { roomId, revoked: true };
  }

  if (action === "purge_samples") {
    const sampleCount = (await db.prepare("SELECT COUNT(*) AS n FROM courses WHERE sample=1").first<{ n: number }>())?.n ?? 0;
    if (sampleCount > 0) {
      await db.batch([
        db.prepare("DELETE FROM camera_scan_events WHERE session_id IN (SELECT s.id FROM sessions s JOIN courses c ON c.id=s.course_id WHERE c.sample=1)"),
        db.prepare("DELETE FROM camera_room_sessions WHERE session_id IN (SELECT s.id FROM sessions s JOIN courses c ON c.id=s.course_id WHERE c.sample=1)"),
        db.prepare("DELETE FROM session_students WHERE session_id IN (SELECT s.id FROM sessions s JOIN courses c ON c.id=s.course_id WHERE c.sample=1)"),
        db.prepare("DELETE FROM sessions WHERE course_id IN (SELECT id FROM courses WHERE sample=1)"),
        db.prepare("DELETE FROM students WHERE course_id IN (SELECT id FROM courses WHERE sample=1)"),
        db.prepare("DELETE FROM courses WHERE sample=1"),
      ]);
    }
    return { purgedCourses: sampleCount };
  }

  if (action === "purge_expired_limits") {
    const [sessionsRes, limitsRes] = await db.batch([
      db.prepare("DELETE FROM login_sessions WHERE expires<=?").bind(now),
      db.prepare("DELETE FROM login_limits WHERE expires<=?").bind(now),
      db.prepare("DELETE FROM camera_pairing_codes WHERE expires_at<=?").bind(now),
    ]);
    return {
      removedSessions: sessionsRes.meta.changes,
      removedLimits: limitsRes.meta.changes,
    };
  }

  throw new RequestIssue("Thao tác quản trị không hợp lệ.");
}
