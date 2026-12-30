import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./db.mjs";
import { serveApi } from "../built/api.mjs";

const base = "https://lopqr.example";
const devices = "/api/v1/device";
const admin = "/api/cameras";
const attendance = "/api/attendance";

function client(db) {
  let cookie = "";
  return async (path, body, token, extraHeaders) => {
    const headers = new Headers(extraHeaders);
    if (cookie) headers.set("Cookie", cookie);
    if (token) headers.set("Authorization", "Bearer " + token);
    if (body) headers.set("Content-Type", "application/json");
    const request = new Request(base + path, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined });
    const reply = await serveApi(request, db, null, "camera-test");
    if (reply.headers.has("Set-Cookie")) cookie = reply.headers.get("Set-Cookie").split(";")[0];
    return { status: reply.status, body: await reply.json(), headers: reply.headers };
  };
}

async function submitOne(esp, data, token) {
  const response = await esp(devices + "/scans", { scans: [data] }, token);
  if (response.status !== 200) return response;
  assert.equal(response.body.results.length, 1);
  const [body] = response.body.results;
  return { status: body.http_status, body };
}

async function success(reply) {
  const { status, body } = await reply;
  assert.equal(status, 200, JSON.stringify(body));
  return body;
}

test("classroom authorization, provisioning rotation, and idempotent attendance including an offline replay", async () => {
  const db = openDatabase(":memory:");
  try {
    const teacher = client(db);
    const otherTeacher = client(db);
    const esp = client(db);
    const denied = await esp(devices + "/session");
    assert.equal(denied.status, 401);
    assert.equal(denied.body.code, "invalid_token");
    assert.match(denied.headers.get("WWW-Authenticate"), /^Bearer/);
    assert.equal(denied.headers.get("Cache-Control"), "private, no-store");

    const password = "sample test phrase for a camera test";
    await success(teacher("/api/account", { action: "register", username: "camera.owner", password }));
    await success(otherTeacher("/api/account", { action: "register", username: "other.owner", password }));
    const { roomId } = await success(teacher(admin, { action: "create", label: "D3-302" }));
    const { roomId: secondRoom } = await success(teacher(admin, { action: "create", label: "D3-303" }));
    // Shared rooms are globally unique (case-insensitive) and visible to all instructors.
    assert.equal((await teacher(admin, { action: "create", label: "D3-302" })).status, 409);
    assert.equal((await otherTeacher(admin, { action: "create", label: "d3-302" })).status, 409);
    assert.ok((await success(otherTeacher(admin))).rooms.some(r => r.id === roomId));

    const { token } = await success(teacher(admin, { action: "issue", roomId, revision: 0 }));
    assert.match(token, /^lqr_cam_[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify((await teacher(admin)).body).includes(token));
    assert.equal((await esp(admin, null, token)).status, 401);
    assert.equal((await esp(attendance, null, token)).status, 401);
    assert.equal((await teacher(devices + "/session")).status, 401);
    const initial = await success(esp(devices + "/session", null, token));
    assert.equal(initial.room.id, roomId);
    assert.equal(initial.mode, "room_schedule");
    assert.equal(initial.session, null);

    const now = Date.now();
    const students = ["00123", "00124", "00125", "00126", "00127"].map(mssv => ({ mssv, name: "Test student " + mssv, group: "ET1" }));
    const create = (code, starts, late, extra = {}) =>
      teacher(attendance, { action: "create", code, students, hours: { starts, late, ...extra } });
    const { sessionId, courseId } = await success(create("MI1041", now - 60000, now + 20000));
    await success(teacher(admin, { action: "assign", roomId, sessionId }));
    // Another teacher cannot assign someone else's session.
    assert.equal((await otherTeacher(admin, { action: "assign", roomId, sessionId })).status, 404);
    const { sessionId: next } = await success(create("MI1042", now + 120000, now + 180000, { roomId: secondRoom }));
    const { token: secondToken } = await success(teacher(admin, { action: "issue", roomId: secondRoom, revision: 0 }));
    const current = await success(esp(devices + "/session", null, token));
    assert.equal(current.session.id, sessionId);
    assert.equal(current.session.state, "open");
    const secondCurrent = await success(esp(devices + "/session", null, secondToken));
    assert.equal(secondCurrent.session.id, next);
    assert.equal(secondCurrent.session.state, "scheduled");

    const scan = { event_id: crypto.randomUUID(), mssv: "00123", scanned_at_ms: current.session.opens_at_ms };
    const submit = (data, bearer = token) => submitOne(esp, data, bearer);
    assert.equal((await esp(devices + "/scans", scan, token)).body.code, "invalid_batch");
    assert.equal((await esp(devices + "/scans/batch", { scans: [scan] }, token)).status, 404);
    assert.equal((await submit({ ...scan, session_id: sessionId })).body.code, "invalid_scan");
    assert.equal((await submit(scan, secondToken)).body.code, "no_active_session");
    assert.equal((await submit({ ...scan, mssv: 123 })).body.code, "invalid_scan");
    assert.equal((await submit({ ...scan, mssv: "00000" })).body.code, "student_not_enrolled");
    assert.equal((await submit({ ...scan, scanned_at_ms: now + 30000 })).body.code, "clock_ahead");
    assert.equal((await submit({ ...scan, scanned_at_ms: now - 90000000 })).body.code, "scan_expired");
    assert.equal((await submit({ ...scan, scanned_at_ms: scan.scanned_at_ms - 1 })).body.code, "no_active_session");

    const both = await Promise.all([success(submit(scan)), success(submit(scan))]);
    assert.deepEqual(both[0], both[1]);
    const receipt = both[0];
    assert.equal(receipt.outcome, "recorded");
    assert.equal(receipt.course_code, "MI1041");
    const competing = await Promise.all(Array.from({ length: 2 }, () => success(
      submit({ ...scan, event_id: crypto.randomUUID(), mssv: "00127" })
    )));
    assert.deepEqual(competing.map(result => result.outcome).sort(), ["already_recorded", "recorded"]);
    assert.equal(receipt.status, "ontime");
    assert.equal(receipt.attendance_scanned_at_ms, scan.scanned_at_ms);
    assert.ok(receipt.received_at_ms >= receipt.attendance_scanned_at_ms);
    assert.equal((await submit({ ...scan, mssv: "00124" })).body.code, "event_conflict");

    await success(teacher(attendance, { action: "scan", sessionId, raw: "00124", scanned: Date.now() }));
    const fromWebcam = await success(submit({ ...scan, event_id: crypto.randomUUID(), mssv: "00124" }));
    assert.equal(fromWebcam.outcome, "already_recorded");
    assert.equal((await teacher(attendance, { action: "scan", sessionId, raw: "00123", scanned: Date.now() })).body.kind, "duplicate");

    // Pin the threshold to an earlier time so equality at the boundary can be tested without timers.
    db.prepare("UPDATE sessions SET late=? WHERE id=?").bind(scan.scanned_at_ms, sessionId).run();
    await new Promise(resolve => setTimeout(resolve, 5));
    // Closing without clean telemetry must be blocked unless forced; once camera reports clean, close succeeds.
    const unconfirmedClose = await teacher(attendance, { action: "close", sessionId });
    assert.equal(unconfirmedClose.status, 409);
    assert.equal(unconfirmedClose.body.code, "cache_not_clean");
    await success(esp(devices + "/session", null, token, { "X-Device-Queue": "0", "X-Device-Review": "0" }));
    const closedResult = await success(teacher(attendance, { action: "close", sessionId }));
    assert.equal(closedResult.cacheFlagged, false);
    const closed = db.prepare("SELECT closed FROM sessions WHERE id=?").bind(sessionId).first().closed;
    assert.equal((await success(esp(devices + "/session", null, token))).session, null);
    const queued = { ...scan, event_id: crypto.randomUUID(), mssv: "00125" };
    const delayed = await success(submit(queued));
    assert.equal(delayed.status, "late");
    assert.equal(delayed.outcome, "recorded");
    assert.ok(delayed.received_at_ms >= closed);
    assert.deepEqual(await success(submit(scan)), receipt);
    assert.equal((await submit({ ...queued, event_id: crypto.randomUUID(), mssv: "00126", scanned_at_ms: closed })).body.code, "no_active_session");

    const { sessionId: following } = await success(create("MI1043", now + 120000, now + 180000, { roomId }));
    assert.equal((await success(esp(devices + "/session", null, token))).session.id, following);
    assert.deepEqual(await success(submit(queued)), delayed);
    const snapshot = await success(teacher(attendance + "?course=" + courseId + "&session=" + sessionId));
    assert.equal(snapshot.members.find(member => member.mssv === "00125").status, "late");

    // Another instructor can rotate and revoke a shared room token with optimistic locking.
    const rotated = await success(otherTeacher(admin, { action: "issue", roomId, revision: 1 }));
    assert.notEqual(rotated.token, token);
    assert.equal((await submit(scan)).status, 401);
    assert.deepEqual(await success(submit(scan, rotated.token)), receipt);
    assert.equal((await teacher(admin, { action: "revoke", roomId, revision: 1 })).status, 409);
    await success(teacher(admin, { action: "revoke", roomId, revision: 2 }));
    assert.equal((await submit(scan, rotated.token)).status, 401);
    assert.equal((await esp(devices + "/session", null, secondToken)).status, 200);
  } finally {
    db.close();
  }
});

test("room-schedule scans without session_id, overlapping check-in windows, and auto-close", async () => {
  const db = openDatabase(":memory:");
  try {
    const teacherA = client(db);
    const teacherB = client(db);
    const esp = client(db);
    const password = "sample test phrase for room schedule";
    await success(teacherA("/api/account", { action: "register", username: "sched.a", password }));
    await success(teacherB("/api/account", { action: "register", username: "sched.b", password }));

    const { roomId } = await success(teacherA(admin, { action: "create", label: "D9-103" }));
    const { token } = await success(teacherA(admin, { action: "issue", roomId, revision: 0 }));
    const submit = (data, bearer = token) => submitOne(esp, data, bearer);

    const now = Date.now();
    // Future class only -> scanning now must return 409 no_active_session.
    const future = await success(teacherA(attendance, {
      action: "create",
      code: "FUTURE1",
      students: [{ mssv: "S0001", name: "Student One", group: "ET1" }],
      hours: { starts: now + 3600000, late: now + 4500000, closesAt: now + 7200000, roomId },
    }));
    const futurePoll = await success(esp(devices + "/session", null, token));
    assert.equal(futurePoll.mode, "room_schedule");
    assert.equal(futurePoll.session.id, future.sessionId);
    assert.equal(futurePoll.session.state, "scheduled");
    assert.equal(futurePoll.session.closes_at_ms, now + 7200000);

    const noClass = await submit({ event_id: crypto.randomUUID(), mssv: "S0001", scanned_at_ms: now });
    assert.equal(noClass.status, 409);
    assert.equal(noClass.body.code, "no_active_session");

    // Schedule two overlapping classes in D9-103 by two different instructors.
    const classA = await success(teacherA(attendance, {
      action: "create",
      code: "MI2010",
      title: "Giải tích",
      students: [
        { mssv: "A0001", name: "Student A", group: "ET1" },
        { mssv: "SHARED1", name: "Shared Student", group: "ET1" },
      ],
      hours: { starts: now - 600000, late: now - 300000, closesAt: now + 600000, roomId },
    }));
    const classB = await success(teacherB(attendance, {
      action: "create",
      code: "IT3020",
      title: "Toán rời rạc",
      students: [
        { mssv: "B0001", name: "Student B", group: "IT1" },
        { mssv: "SHARED1", name: "Shared Student", group: "IT1" },
      ],
      hours: { starts: now - 60000, late: now + 600000, closesAt: now + 3600000, roomId },
    }));

    // Unenrolled student -> 422 student_not_enrolled.
    const unknown = await submit({ event_id: crypto.randomUUID(), mssv: "99999", scanned_at_ms: now });
    assert.equal(unknown.status, 422);
    assert.equal(unknown.body.code, "student_not_enrolled");

    // Student A scans during overlap -> routes to Class A (late at `now`).
    const evA = crypto.randomUUID();
    const recA = await success(submit({ event_id: evA, mssv: "A0001", scanned_at_ms: now }));
    assert.equal(recA.outcome, "recorded");
    assert.equal(recA.status, "late");
    assert.equal(recA.session_id, classA.sessionId);
    assert.equal(recA.course_code, "MI2010");

    // Student B scans during overlap -> routes to Class B (ontime at `now`).
    const evB = crypto.randomUUID();
    const recB = await success(submit({ event_id: evB, mssv: "B0001", scanned_at_ms: now }));
    assert.equal(recB.outcome, "recorded");
    assert.equal(recB.status, "ontime");
    assert.equal(recB.session_id, classB.sessionId);
    assert.equal(recB.course_code, "IT3020");

    // Idempotent replay without session_id and conflict check.
    assert.deepEqual(await success(submit({ event_id: evB, mssv: "B0001", scanned_at_ms: now })), recB);
    assert.equal((await submit({ event_id: evB, mssv: "A0001", scanned_at_ms: now })).body.code, "event_conflict");

    // Student enrolled in both classes: early scan records Class A (ontime), second scan during overlap records Class B (ontime), third returns already_recorded.
    const sharedA = await success(submit({ event_id: crypto.randomUUID(), mssv: "SHARED1", scanned_at_ms: now - 400000 }));
    assert.equal(sharedA.session_id, classA.sessionId);
    assert.equal(sharedA.course_code, "MI2010");
    assert.equal(sharedA.status, "ontime");
    assert.equal(sharedA.outcome, "recorded");

    const sharedB = await success(submit({ event_id: crypto.randomUUID(), mssv: "SHARED1", scanned_at_ms: now }));
    assert.equal(sharedB.session_id, classB.sessionId);
    assert.equal(sharedB.course_code, "IT3020");
    assert.equal(sharedB.status, "ontime");
    assert.equal(sharedB.outcome, "recorded");

    const sharedRepeat = await success(submit({ event_id: crypto.randomUUID(), mssv: "SHARED1", scanned_at_ms: now }));
    assert.equal(sharedRepeat.session_id, classB.sessionId);
    assert.equal(sharedRepeat.outcome, "already_recorded");

    // Auto-closed session: scan at `now` fails with no_active_session, while delayed offline scan within [starts, closesAt) succeeds.
    const { roomId: closedRoomId } = await success(teacherA(admin, { action: "create", label: "D9-104" }));
    const { token: closedToken } = await success(teacherA(admin, { action: "issue", roomId: closedRoomId, revision: 0 }));
    const pastClass = await success(teacherA(attendance, {
      action: "create",
      code: "ET4040",
      students: [{ mssv: "C0001", name: "Student C", group: "ET2" }],
      hours: { starts: now - 120000, late: now - 60000, closesAt: now - 10000, roomId: closedRoomId },
    }));
    assert.equal((await success(esp(devices + "/session", null, closedToken))).session, null);
    assert.equal((await submit({ event_id: crypto.randomUUID(), mssv: "C0001", scanned_at_ms: now }, closedToken)).body.code, "no_active_session");
    const offlineOk = await success(submit({ event_id: crypto.randomUUID(), mssv: "C0001", scanned_at_ms: now - 30000 }, closedToken));
    assert.equal(offlineOk.session_id, pastClass.sessionId);
    assert.equal(offlineOk.course_code, "ET4040");
    assert.equal(offlineOk.outcome, "recorded");
    assert.equal(offlineOk.status, "late");
  } finally {
    db.close();
  }
});

test("batch flush, camera cache telemetry, session-close cache guard, and automatic flag clearing", async () => {
  const db = openDatabase(":memory:");
  try {
    const teacherA = client(db);
    const teacherB = client(db);
    const esp = client(db);
    const password = "sample test phrase for batch cache sync";
    await success(teacherA("/api/account", { action: "register", username: "batch.a", password }));
    await success(teacherB("/api/account", { action: "register", username: "batch.b", password }));

    const { roomId } = await success(teacherA(admin, { action: "create", label: "D9-205" }));
    const { token } = await success(teacherA(admin, { action: "issue", roomId, revision: 0 }));

    const now = Date.now();
    const classA = await success(teacherA(attendance, {
      action: "create",
      code: "MI3010",
      students: [
        { mssv: "S001", name: "Student 1", group: "ET1" },
        { mssv: "S002", name: "Student 2", group: "ET1" },
      ],
      hours: { starts: now - 600000, late: now + 300000, closesAt: now + 600000, roomId },
    }));
    const classB = await success(teacherB(attendance, {
      action: "create",
      code: "IT4010",
      students: [{ mssv: "S003", name: "Student 3", group: "IT1" }],
      hours: { starts: now - 60000, late: now + 300000, closesAt: now + 600000, roomId },
    }));

    // Empty or oversized batches must be rejected with 400 invalid_batch.
    const emptyBatch = await esp(devices + "/scans", { scans: [] }, token);
    assert.equal(emptyBatch.status, 400);
    assert.equal(emptyBatch.body.code, "invalid_batch");
    const bigBatch = await esp(devices + "/scans", { scans: Array.from({ length: 21 }, () => ({})) }, token);
    assert.equal(bigBatch.status, 400);
    assert.equal(bigBatch.body.code, "invalid_batch");

    // Mixed batch: valid Class A, valid overlapping Class B, unenrolled, malformed, and idempotent replay.
    const ev1 = crypto.randomUUID();
    const ev2 = crypto.randomUUID();
    const ev3 = crypto.randomUUID();
    const batch1 = await success(esp(devices + "/scans", {
      scans: [
        { event_id: ev1, mssv: "S001", scanned_at_ms: now - 10000 },
        { event_id: ev2, mssv: "S003", scanned_at_ms: now - 5000 },
        { event_id: ev3, mssv: "99999", scanned_at_ms: now - 4000 },
        { event_id: "not-a-uuid", mssv: 123, scanned_at_ms: now },
        { event_id: ev1, mssv: "S001", scanned_at_ms: now - 10000 },
        null,
      ],
      pending_after: 0, // Obsolete predictions must not override measured headers.
      review_count: 0,
    }, token, { "X-Device-Queue": "2", "X-Device-Review": "1" }));

    assert.equal(batch1.results.length, 6);
    assert.equal(batch1.results[0].http_status, 200);
    assert.equal(batch1.results[0].outcome, "recorded");
    assert.equal(batch1.results[0].course_code, "MI3010");
    assert.equal(batch1.results[0].session_id, classA.sessionId);

    assert.equal(batch1.results[1].http_status, 200);
    assert.equal(batch1.results[1].outcome, "recorded");
    assert.equal(batch1.results[1].course_code, "IT4010");
    assert.equal(batch1.results[1].session_id, classB.sessionId);

    assert.equal(batch1.results[2].http_status, 422);
    assert.equal(batch1.results[2].code, "student_not_enrolled");

    assert.equal(batch1.results[3].http_status, 400);
    assert.equal(batch1.results[3].code, "invalid_scan");

    assert.deepEqual(batch1.results[4], batch1.results[0]);
    assert.equal(batch1.results[5].code, "invalid_scan");

    const replay = await success(esp(devices + "/scans", { scans: [
      { mssv: "s001", scanned_at_ms: now - 10000, event_id: ev1.toUpperCase() },
      { event_id: ev1, mssv: "S002", scanned_at_ms: now - 10000 },
      { event_id: ev2, mssv: "S003", scanned_at_ms: now - 5000 },
    ] }, token));
    assert.deepEqual(replay.results[0], batch1.results[0]);
    assert.equal(replay.results[1].code, "event_conflict");
    assert.deepEqual(replay.results[2], batch1.results[1]);

    // A full 20-item batch of rapid byte-identical duplicates stays within the body cap and yields identical results.
    const evDup = crypto.randomUUID();
    const dupScan = { event_id: evDup, mssv: "S001", scanned_at_ms: now - 3000 };
    const dupBatch = await success(esp(devices + "/scans", { scans: Array.from({ length: 20 }, () => dupScan) }, token));
    assert.equal(dupBatch.results.length, 20);
    assert.equal(dupBatch.results[0].outcome, "already_recorded");
    for (const r of dupBatch.results) assert.deepEqual(r, dupBatch.results[0]);

    // Camera telemetry is reflected on GET /api/cameras and snapshot cameraSync.
    const roomsRes = await success(teacherA(admin));
    const room = roomsRes.rooms.find(r => r.id === roomId);
    assert.equal(room.pendingCount, 2);
    assert.equal(room.reviewCount, 1);
    assert.ok(room.lastSeenAt > 0);
    assert.equal(room.lastCleanAt, null);

    const beforeCloseSnap = await success(teacherA(attendance + "?session=" + classA.sessionId));
    const sessBeforeClose = beforeCloseSnap.sessions.find(s => s.id === classA.sessionId);
    assert.equal(sessBeforeClose.cameraSync.state, "pending");
    assert.equal(sessBeforeClose.cameraSync.flagged, true);

    // Unforced close is blocked with 409 cache_not_clean.
    const blockedClose = await teacherA(attendance, { action: "close", sessionId: classA.sessionId });
    assert.equal(blockedClose.status, 409);
    assert.equal(blockedClose.body.code, "cache_not_clean");
    assert.equal(blockedClose.body.cameraSync.state, "pending");

    // Forced close succeeds and flags the session.
    const forcedClose = await success(teacherA(attendance, { action: "close", sessionId: classA.sessionId, force: true }));
    assert.equal(forcedClose.cacheFlagged, true);
    assert.equal(forcedClose.cameraSync.state, "pending");
    const closedSnap = await success(teacherA(attendance + "?session=" + classA.sessionId));
    const sessClosed = closedSnap.sessions.find(s => s.id === classA.sessionId);
    assert.equal(sessClosed.closeCacheFlagged, true);
    assert.equal(sessClosed.cameraSync.flagged, true);

    // A post-flush heartbeat reports the actual remaining review count.
    const batch2 = await success(esp(devices + "/scans", {
      scans: [{ event_id: crypto.randomUUID(), mssv: "S002", scanned_at_ms: now - 3000 }],
    }, token));
    assert.equal(batch2.results[0].http_status, 200);
    assert.equal(batch2.results[0].outcome, "recorded");
    assert.equal(batch2.results[0].session_id, classA.sessionId);

    await success(esp(devices + "/session", null, token, { "X-Device-Queue": "0", "X-Device-Review": "1" }));
    const reviewSnap = await success(teacherA(attendance + "?session=" + classA.sessionId));
    assert.equal(reviewSnap.sessions.find(s => s.id === classA.sessionId).cameraSync.state, "review");
    assert.equal(reviewSnap.sessions.find(s => s.id === classA.sessionId).cameraSync.flagged, true);

    // Once review queue is cleared and camera reports clean after close, flag clears automatically!
    await new Promise(resolve => setTimeout(resolve, 5));
    await success(esp(devices + "/session", null, token, { "X-Device-Queue": "0", "X-Device-Review": "0" }));

    const cleanSnap = await success(teacherA(attendance + "?session=" + classA.sessionId));
    const cleanSess = cleanSnap.sessions.find(s => s.id === classA.sessionId);
    assert.equal(cleanSess.cameraSync.state, "clean");
    assert.equal(cleanSess.cameraSync.flagged, false);
    assert.equal(cleanSnap.members.find(m => m.mssv === "S002").status, "ontime");

    // Headerless and partial reports must not renew an old clean snapshot.
    db.prepare("UPDATE camera_rooms SET last_clean_at=123 WHERE id=?").bind(roomId).run();
    await success(esp(devices + "/session", null, token));
    await success(esp(devices + "/session", null, token, { "X-Device-Queue": "0" }));
    assert.equal(db.prepare("SELECT last_clean_at FROM camera_rooms WHERE id=?").bind(roomId).first().last_clean_at, 123);

    // Room rename & delete: non-creator instructor is denied (403), creator or admin succeeds.
    assert.equal((await teacherB(admin, { action: "rename", roomId, label: "D9-999" })).status, 403);
    assert.equal((await teacherB(admin, { action: "delete", roomId })).status, 403);

    await success(teacherA(admin, { action: "rename", roomId, label: "D9-206" }));
    assert.equal((await success(teacherA(admin))).rooms.find(r => r.id === roomId).label, "D9-206");

    const delRoom = await success(teacherA(admin, { action: "delete", roomId }));
    assert.equal(delRoom.deleted, roomId);
    assert.equal(delRoom.detachedSessions, 2);

    // Room is gone, device token is rejected with 401, and session attendance data is preserved.
    assert.ok(!(await success(teacherA(admin))).rooms.some(r => r.id === roomId));
    assert.equal((await esp(devices + "/session", null, token)).status, 401);
    const afterRoomDelete = await success(teacherA(attendance + "?session=" + classA.sessionId));
    const detachedSess = afterRoomDelete.sessions.find(s => s.id === classA.sessionId);
    assert.equal(detachedSess.roomId, null);
    assert.equal(detachedSess.roomLabel, null);
    assert.equal(afterRoomDelete.members.find(m => m.mssv === "S001").status, "ontime");
    assert.equal(afterRoomDelete.members.find(m => m.mssv === "S002").status, "ontime");
  } finally {
    db.close();
  }
});

test("quick pairing codes: claim, single-use replay, expected_room_id guard, invalidation, and room deletion", async () => {
  const db = openDatabase(":memory:");
  try {
    const teacher = client(db);
    const esp = client(db);
    const password = "sample test phrase for quick pairing";
    await success(teacher("/api/account", { action: "register", username: "pair.owner", password }));

    const { roomId: roomA } = await success(teacher(admin, { action: "create", label: "D9-301" }));
    const { roomId: roomB } = await success(teacher(admin, { action: "create", label: "D9-302" }));

    // Issue initial permanent token for Room A; creating a quick-pairing code does not revoke it until claimed.
    const { token: initialToken } = await success(teacher(admin, { action: "issue", roomId: roomA, revision: 0 }));

    // Invalid config validation.
    const badCfg = await teacher(admin, { action: "pair", roomId: roomA, revision: 1, config: { flash: 999 } });
    assert.equal(badCfg.status, 400);

    // Optimistic lock check.
    const stalePair = await teacher(admin, { action: "pair", roomId: roomA, revision: 0 });
    assert.equal(stalePair.status, 409);

    const paired = await success(teacher(admin, {
      action: "pair",
      roomId: roomA,
      revision: 1,
      config: { flash: 64, vflip: 1, hmirror: 0, cd: 2000, ntp: "time.google.com" },
    }));
    assert.match(paired.code, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$/);
    assert.ok(paired.expiresAt > Date.now());
    assert.deepEqual(paired.config, { flash: 64, vflip: 1, hmirror: 0, cd: 2000, ntp: "time.google.com" });

    // Existing token still works before claim completes.
    assert.equal((await esp(devices + "/session", null, initialToken)).status, 200);

    // Malformed code rejected with 400.
    const badCode = await esp(devices + "/claim", { code: "BAD" });
    assert.equal(badCode.status, 400);
    assert.equal(badCode.body.code, "invalid_pairing_code");

    // Wrong expected_room_id fails with 409 room_mismatch and does NOT consume the pairing code.
    const mismatch = await esp(devices + "/claim", { code: paired.code, expected_room_id: roomB });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.body.code, "room_mismatch");

    // Valid claim exchanges code for a fresh permanent token, rotates old token, returns config, and records telemetry.
    const claimed = await success(esp(devices + "/claim", {
      code: paired.code.toLowerCase(),
      expected_room_id: roomA,
    }, null, { "X-Device-Queue": "0", "X-Device-Review": "0" }));
    assert.match(claimed.token, /^lqr_cam_[a-f0-9]{64}$/);
    assert.notEqual(claimed.token, initialToken);
    assert.equal(claimed.room.id, roomA);
    assert.equal(claimed.room.label, "D9-301");
    assert.equal(claimed.mode, "room_schedule");
    assert.deepEqual(claimed.config, { flash: 64, vflip: 1, hmirror: 0, cd: 2000, ntp: "time.google.com" });

    // Old token is now invalidated; new token works; replaying the pairing code fails with 401.
    assert.equal((await esp(devices + "/session", null, initialToken)).status, 401);
    assert.equal((await esp(devices + "/session", null, claimed.token)).status, 200);
    const replay = await esp(devices + "/claim", { code: paired.code });
    assert.equal(replay.status, 401);
    assert.equal(replay.body.code, "invalid_pairing_code");

    const roomsAfterClaim = await success(teacher(admin));
    const roomARow = roomsAfterClaim.rooms.find(r => r.id === roomA);
    assert.equal(roomARow.pendingCount, 0);
    assert.equal(roomARow.reviewCount, 0);
    assert.ok(roomARow.lastCleanAt > 0);

    // Revoking room access invalidates any pending unconsumed pairing code, and deleting a room with an active pairing code succeeds.
    const paired2 = await success(teacher(admin, { action: "pair", roomId: roomA, revision: roomARow.revision }));
    await success(teacher(admin, { action: "revoke", roomId: roomA, revision: roomARow.revision }));
    assert.equal((await esp(devices + "/claim", { code: paired2.code })).status, 401);

    await success(teacher(admin, { action: "pair", roomId: roomB, revision: 0 }));
    await success(teacher(admin, { action: "delete", roomId: roomB }));
  } finally {
    db.close();
  }
});

test("rejected scan issue logging, remote review clear timestamp, and room deletion cleanup", async () => {
  const db = openDatabase(":memory:");
  try {
    const teacher = client(db);
    const esp = client(db);
    const password = "sample test phrase for scan issues";
    await success(teacher("/api/account", { action: "register", username: "issues.owner", password }));

    const { roomId } = await success(teacher(admin, { action: "create", label: "D9-401" }));
    const { token } = await success(teacher(admin, { action: "issue", roomId, revision: 0 }));
    const now = Date.now();

    // 1. Single scan rejected with no_active_session -> recorded in room issues.
    const singleErr = await submitOne(esp, {
      event_id: crypto.randomUUID(),
      mssv: "20230001",
      scanned_at_ms: now,
    }, token);
    assert.equal(singleErr.status, 409);
    assert.equal(singleErr.body.code, "no_active_session");

    // 2. Open class and send a batch with student_not_enrolled + invalid_scan -> both recorded.
    await success(teacher(attendance, {
      action: "create",
      code: "IT3080",
      students: [{ mssv: "20230002", name: "Valid Student", group: "IT1" }],
      hours: { starts: now - 60000, late: now + 600000, closesAt: now + 1200000, roomId },
    }));
    const batchErr = await success(esp(devices + "/scans", {
      scans: [
        { event_id: crypto.randomUUID(), mssv: "99999999", scanned_at_ms: now },
        { event_id: "bad-uuid", mssv: "20230003", scanned_at_ms: now },
      ],
    }, token));
    assert.equal(batchErr.results[0].code, "student_not_enrolled");
    assert.equal(batchErr.results[1].code, "invalid_scan");

    const rooms1 = await success(teacher(admin));
    const room1 = rooms1.rooms.find(r => r.id === roomId);
    assert.equal(room1.issues.length, 3);
    assert.deepEqual(room1.issues.map(i => i.code).sort(), ["invalid_scan", "no_active_session", "student_not_enrolled"]);
    assert.ok(room1.issues.some(i => i.mssv === "20230001" && i.httpStatus === 409));
    assert.ok(room1.issues.some(i => i.mssv === "99999999" && i.httpStatus === 422));

    // 3. Clearing issues removes server logs and exposes review_cleared_at_ms to device endpoints.
    const cleared = await success(teacher(admin, { action: "clear_issues", roomId }));
    assert.ok(cleared.clearedAt > 0);
    const rooms2 = await success(teacher(admin));
    const room2 = rooms2.rooms.find(r => r.id === roomId);
    assert.equal(room2.issues.length, 0);
    assert.equal(room2.reviewClearedAt, cleared.clearedAt);

    const sessAfterClear = await success(esp(devices + "/session", null, token, { "X-Device-Queue": "0", "X-Device-Review": "0" }));
    assert.equal(sessAfterClear.review_cleared_at_ms, cleared.clearedAt);

    const batchAfterClear = await success(esp(devices + "/scans", {
      scans: [{ event_id: crypto.randomUUID(), mssv: "20230002", scanned_at_ms: now }],
    }, token));
    assert.equal(batchAfterClear.review_cleared_at_ms, cleared.clearedAt);

    // 4. Deleting a room with logged issues succeeds cleanly.
    await submitOne(esp, { event_id: crypto.randomUUID(), mssv: "88888888", scanned_at_ms: now }, token);
    await success(teacher(admin, { action: "delete", roomId }));
  } finally {
    db.close();
  }
});

test("camera online/offline status across cameras, attendance snapshot, and admin overview", async () => {
  const db = openDatabase(":memory:");
  try {
    const teacher = client(db);
    const esp = client(db);
    const password = "sample test phrase for online status";
    await success(teacher("/api/account", { action: "register", username: "online.admin", password }));

    const { roomId } = await success(teacher(admin, { action: "create", label: "D9-501" }));

    // 1. Unpaired room -> online: false everywhere.
    assert.equal((await success(teacher(admin))).rooms.find(r => r.id === roomId).online, false);
    assert.equal((await success(teacher(attendance))).rooms.find(r => r.id === roomId).online, false);
    assert.equal((await success(teacher("/api/admin"))).rooms.find(r => r.id === roomId).online, false);

    // 2. Paired room never seen -> online: false everywhere.
    const { token } = await success(teacher(admin, { action: "issue", roomId, revision: 0 }));
    assert.equal((await success(teacher(admin))).rooms.find(r => r.id === roomId).online, false);
    assert.equal((await success(teacher(attendance))).rooms.find(r => r.id === roomId).online, false);
    assert.equal((await success(teacher("/api/admin"))).rooms.find(r => r.id === roomId).online, false);

    // 3. Paired room after device heartbeat -> online: true everywhere.
    await success(esp(devices + "/session", null, token, { "X-Device-Queue": "0", "X-Device-Review": "0" }));
    assert.equal((await success(teacher(admin))).rooms.find(r => r.id === roomId).online, true);
    assert.equal((await success(teacher(attendance))).rooms.find(r => r.id === roomId).online, true);
    assert.equal((await success(teacher("/api/admin"))).rooms.find(r => r.id === roomId).online, true);

    // 4. Stale room (last_seen_at & last_clean_at 10 hours ago, queue=0, review=0):
    //    online: false everywhere, open session stale+flagged, closed session clean+unflagged (if closed before last_clean_at).
    const now = Date.now();
    const tenHoursAgo = now - 10 * 60 * 60 * 1000;
    const openCourse = await success(teacher(attendance, {
      action: "create",
      code: "IT4020",
      students: [{ mssv: "20231001", name: "Student Open", group: "IT1" }],
      hours: { starts: now - 60000, late: now + 600000, closesAt: now + 1200000, roomId },
    }));
    const closedCourse = await success(teacher(attendance, {
      action: "create",
      code: "IT4021",
      students: [{ mssv: "20231002", name: "Student Closed", group: "IT1" }],
      hours: { starts: tenHoursAgo - 3600000, late: tenHoursAgo - 3000000, closesAt: tenHoursAgo - 600000, roomId },
    }));
    await success(teacher(attendance, { action: "close", sessionId: closedCourse.sessionId, force: true }));
    db.prepare("UPDATE sessions SET closed=? WHERE id=?").bind(tenHoursAgo - 600000, closedCourse.sessionId).run();
    db.prepare("UPDATE camera_rooms SET last_seen_at=?, last_clean_at=?, pending_count=0, review_count=0 WHERE id=?")
      .bind(tenHoursAgo, tenHoursAgo, roomId).run();

    assert.equal((await success(teacher(admin))).rooms.find(r => r.id === roomId).online, false);
    assert.equal((await success(teacher("/api/admin"))).rooms.find(r => r.id === roomId).online, false);
    const staleSnap = await success(teacher(attendance));
    assert.equal(staleSnap.rooms.find(r => r.id === roomId).online, false);

    const openSess = staleSnap.sessions.find(s => s.id === openCourse.sessionId);
    assert.equal(openSess.cameraSync.online, false);
    assert.equal(openSess.cameraSync.state, "stale");
    assert.equal(openSess.cameraSync.flagged, true);

    const closedSess = staleSnap.sessions.find(s => s.id === closedCourse.sessionId);
    assert.equal(closedSess.cameraSync.online, false);
    assert.equal(closedSess.cameraSync.state, "clean");
    assert.equal(closedSess.cameraSync.flagged, false);

    // 5. Revoked room with recent last_seen_at -> online: false everywhere.
    await success(esp(devices + "/session", null, token, { "X-Device-Queue": "0", "X-Device-Review": "0" }));
    assert.equal((await success(teacher(admin))).rooms.find(r => r.id === roomId).online, true);
    await success(teacher(admin, { action: "revoke", roomId, revision: 1 }));
    assert.equal((await success(teacher(admin))).rooms.find(r => r.id === roomId).online, false);
    assert.equal((await success(teacher(attendance))).rooms.find(r => r.id === roomId).online, false);
    assert.equal((await success(teacher("/api/admin"))).rooms.find(r => r.id === roomId).online, false);
  } finally {
    db.close();
  }
});
