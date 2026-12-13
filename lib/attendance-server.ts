import type { Course, Session, SessionHours, Student, Member, Snapshot } from "./attendance-types";
import { validateRoster, resolveQr } from "./roster";

export class RequestIssue extends Error {
  constructor(message: string, public status = 400, public extra: object = {}) { super(message); }
}
const studentFields = 'mssv, name, student_group AS "group"';
const memberFields = studentFields + ", scanned, received, status";
const sampleStudents = [
  ["20260001", "Nguyễn Minh Anh", "ET1"], ["20260002", "Trần Gia Bảo", "ET1"],
  ["20260003", "Lê Hoàng Dương", "ET2"], ["20260004", "Phạm Thu Hà", "ET1"],
  ["20260005", "Đỗ Quốc Huy", "ET2"], ["20260006", "Vũ Khánh Linh", "ET1"],
  ["20260007", "Bùi Phương Mai", "ET1"], ["20260008", "Hoàng Hải Nam", "ET2"],
].map(([mssv,name,group]) => ({ mssv,name,group }));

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

function copyRoster(db: D1Database, courseId: string) {
  return db.prepare("INSERT INTO session_students(session_id,mssv,name,student_group) SELECT b.id,s.mssv,s.name,s.student_group FROM sessions b JOIN students s ON s.course_id=b.course_id WHERE b.course_id=? AND b.closed IS NULL ON CONFLICT(session_id,mssv) DO NOTHING").bind(courseId);
}
function schedule(hours: unknown): SessionHours {
  const t = hours as SessionHours | null;
  if (!t || !Number.isSafeInteger(t.starts) || !Number.isSafeInteger(t.late) || t.starts <= 0 || t.late < t.starts || t.late >= 8640000000000000)
    throw new RequestIssue("Giờ tính muộn phải bằng hoặc sau giờ mở buổi.");
  return { starts: t.starts, late: t.late };
}
function insertSession(db: D1Database, courseId: string, id: string, t: SessionHours) {
  return db.prepare("INSERT INTO sessions(id,course_id,starts,late) VALUES(?,?,?,?)").bind(id,courseId,t.starts,t.late);
}
async function owned(db: D1Database, owner: string, id: string) {
  if (!id || !await db.prepare("SELECT id FROM courses WHERE id=? AND owner=?").bind(id,owner).first()) throw new RequestIssue("Không tìm thấy lớp học này.",404);
}
async function initialSample(db: D1Database, owner: string) {
  const id = "demo-"+owner, sessionId = "buoi-"+id;
  const starts = Math.floor(Date.now()/60000)*60000;
  await db.batch([
    db.prepare("INSERT INTO courses(id,owner,code,title,sample,created) VALUES(?,?,?,?,1,?) ON CONFLICT(id) DO NOTHING").bind(id,owner,"MI1041","Lớp thực hành QR",starts),
    ...rosterInserts(db,id,sampleStudents),
    db.prepare("INSERT INTO sessions(id,course_id,starts,late) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING").bind(sessionId,id,starts,starts+15*60000),
    copyRoster(db,id),
  ]);
}
export async function snapshot(db: D1Database, owner: string, wantedCourse: string|null, wantedSession: string|null): Promise<Snapshot> {
  const courseQuery = db.prepare("SELECT c.id,c.code,c.title,c.sample,c.created,(SELECT COUNT(*) FROM students s WHERE s.course_id=c.id) AS size FROM courses c WHERE owner=? ORDER BY c.sample,c.created DESC").bind(owner);
  let courses = (await courseQuery.all<Course>()).results;
  if (!courses.length) { await initialSample(db,owner); courses = (await courseQuery.all<Course>()).results; }
  const sessions = (await db.prepare('SELECT b.id,b.course_id AS "courseId",b.starts,b.late,b.closed,COUNT(m.mssv) AS size,COUNT(m.scanned) AS present FROM sessions b JOIN courses c ON c.id=b.course_id LEFT JOIN session_students m ON m.session_id=b.id WHERE c.owner=? GROUP BY b.id ORDER BY (b.closed IS NULL) DESC,b.starts DESC,b.id DESC').bind(owner).all<Session>()).results;
  const chosenSession = wantedSession ? sessions.find(v => v.id===wantedSession) : null;
  const course = courses.find(c => c.id === (chosenSession?.courseId || wantedCourse)) || courses[0];
  const session = chosenSession || sessions.find(s => s.courseId===course.id);
  const students = (await db.prepare("SELECT "+studentFields+" FROM students WHERE course_id=? ORDER BY mssv").bind(course.id).all<Student>()).results;
  const members = session ? (await db.prepare("SELECT "+memberFields+" FROM session_students WHERE session_id=? ORDER BY (scanned IS NULL),scanned DESC,mssv").bind(session.id).all<Member>()).results : [];
  return { courses,sessions,courseId:course.id,sessionId:session?.id??null,students,members,now:Date.now() };
}
function parseRows(rows: unknown) {
  try { return validateRoster(rows); } catch (e) { throw new RequestIssue((e as Error).message); }
}
type Action = { action?:string; courseId?:string; sessionId?:string; code?:string; title?:string; students?:unknown; hours?:unknown; raw?:unknown; scanned?:unknown };

export async function change(db: D1Database, owner: string, input: Action, received: number) {
  if (input.action === "create") {
    const code=String(input.code||"").trim().toUpperCase(), title=String(input.title||"").trim();
    if (!code || code.length>32 || title.length>120) throw new RequestIssue("Nhập mã lớp từ 1–32 ký tự và tên lớp tối đa 120 ký tự.");
    const students = parseRows(input.students ?? []), id=crypto.randomUUID(), sessionId=crypto.randomUUID();
    const statements = [db.prepare("INSERT INTO courses(id,owner,code,title,sample,created) VALUES(?,?,?,?,0,?)").bind(id,owner,code,title,received), ...rosterInserts(db,id,students)];
    if (input.hours) statements.push(insertSession(db,id,sessionId,schedule(input.hours)),copyRoster(db,id));
    try { await db.batch(statements); }
    catch(e) { if (String(e).includes("UNIQUE constraint") || (e as { code?: string })?.code === "23505") throw new RequestIssue("Bạn đã tạo một lớp có mã này.",409); throw e; }
    return { courseId:id, sessionId:input.hours?sessionId:null, count:students.length };
  }
  if (input.action==="import" || input.action==="open") {
    const id=String(input.courseId||""); await owned(db,owner,id);
    if (input.action === "import") {
      const rows=parseRows(input.students);
      if (!rows.length) throw new RequestIssue("Chưa có sinh viên để nhập.");
      const result = await db.batch([...rosterInserts(db,id,rows),copyRoster(db,id)]);
      return { courseId:id, count:result.slice(0,-1).reduce((sum,r)=>sum+r.meta.changes,0) };
    }
    const sessionId=crypto.randomUUID();
    try { await db.batch([insertSession(db,id,sessionId,schedule(input.hours)),copyRoster(db,id)]); }
    catch(e) { if (String(e).includes("UNIQUE constraint") || (e as { code?: string })?.code === "23505") throw new RequestIssue("Lớp đã có một buổi chưa đóng.",409); throw e; }
    return { courseId:id,sessionId };
  }
  const sessionId=String(input.sessionId||"");
  const session=await db.prepare('SELECT b.id,b.starts,b.late,b.closed,b.course_id AS "courseId" FROM sessions b JOIN courses c ON c.id=b.course_id WHERE b.id=? AND c.owner=?').bind(sessionId,owner).first<Session>();
  if (!session) throw new RequestIssue("Không tìm thấy buổi điểm danh.",404);
  if (input.action==="close") {
    await db.prepare("UPDATE sessions SET closed=? WHERE id=? AND closed IS NULL").bind(received,sessionId).run();
    return { courseId:session.courseId,sessionId };
  }
  if (input.action!=="scan") throw new RequestIssue("Thao tác không hợp lệ.");
  if (session.closed!==null) throw new RequestIssue("Buổi học đã đóng.",409);
  if (received<session.starts) throw new RequestIssue("Chưa tới giờ mở buổi điểm danh.",409);
  const scanned=input.scanned;
  if (typeof scanned!=="number" || !Number.isSafeInteger(scanned) || scanned>received+2000 || scanned<received-120000)
    throw new RequestIssue("Thời điểm quét đã quá cũ hoặc đồng hồ chưa đồng bộ. Hãy tải lại trang và quét lại.");
  const at=Math.min(scanned,received);
  if (at<session.starts) throw new RequestIssue("Mã được quét trước giờ mở buổi.",409);
  const roster=(await db.prepare("SELECT mssv FROM session_students WHERE session_id=?").bind(sessionId).all<{mssv:string}>()).results;
  const id=resolveQr(typeof input.raw==="string"?input.raw:"",roster.map(r=>r.mssv));
  if (!id) throw new RequestIssue("Mã QR không khớp với một MSSV trong danh sách buổi học.",422);
  // The conditional write is the single admission point for simultaneous or retried scans.
  const result=await db.prepare("UPDATE session_students SET scanned=?,received=?,status=? WHERE session_id=? AND mssv=? AND scanned IS NULL AND EXISTS (SELECT 1 FROM sessions WHERE id=? AND closed IS NULL AND starts<=?)").bind(at,received,at>=session.late?"late":"ontime",sessionId,id,sessionId,at).run();
  const member=await db.prepare("SELECT "+memberFields+" FROM session_students WHERE session_id=? AND mssv=?").bind(sessionId,id).first<Member>();
  if (!result.meta.changes) {
    if (member?.scanned!=null) throw new RequestIssue("Sinh viên đã điểm danh trong buổi này.",409,{kind:"duplicate",member});
    throw new RequestIssue("Buổi học đã đóng.",409);
  }
  return {member};
}
