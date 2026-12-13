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
  return async (path, body, token) => {
    const headers = new Headers();
    if (cookie) headers.set("Cookie", cookie);
    if (token) headers.set("Authorization", "Bearer " + token);
    if (body) headers.set("Content-Type", "application/json");
    const request = new Request(base + path, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined });
    const reply = await serveApi(request, db, null, "camera-test");
    if (reply.headers.has("Set-Cookie")) cookie = reply.headers.get("Set-Cookie").split(";")[0];
    return { status: reply.status, body: await reply.json(), headers: reply.headers };
  };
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
    assert.equal((await otherTeacher(admin, { action: "issue", roomId, revision: 0 })).status, 404);
    assert.equal((await teacher(admin, { action: "create", label: "D3-302" })).status, 409);
    const { token } = await success(teacher(admin, { action: "issue", roomId, revision: 0 }));
    assert.match(token, /^lqr_cam_[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify((await teacher(admin)).body).includes(token));
    assert.equal((await esp(admin, null, token)).status, 401);
    assert.equal((await esp(attendance, null, token)).status, 401);
    assert.equal((await teacher(devices + "/session")).status, 401);
    const initial = await success(esp(devices + "/session", null, token));
    assert.equal(initial.room.id, roomId);
    assert.equal(initial.session, null);

    const now = Date.now();
    const students = ["00123", "00124", "00125", "00126", "00127"].map(mssv => ({ mssv, name: "Test student " + mssv, group: "ET1" }));
    const create = (code, starts, late) => teacher(attendance, { action: "create", code, students, hours: { starts, late } });
    const { sessionId, courseId } = await success(create("MI1041", now - 60000, now + 20000));
    await success(teacher(admin, { action: "assign", roomId, sessionId }));
    assert.equal((await teacher(admin, { action: "assign", roomId: secondRoom, sessionId })).status, 409);
    const { sessionId: next } = await success(create("MI1042", now + 120000, now + 180000));
    assert.equal((await teacher(admin, { action: "assign", roomId, sessionId: next })).status, 409);
    await success(teacher(admin, { action: "assign", roomId: secondRoom, sessionId: next }));
    const { token: secondToken } = await success(teacher(admin, { action: "issue", roomId: secondRoom, revision: 0 }));
    const current = await success(esp(devices + "/session", null, token));
    assert.equal(current.session.id, sessionId);
    assert.equal(current.session.state, "open");
    assert.equal((await success(esp(devices + "/session", null, secondToken))).session.state, "scheduled");

    const scan = { event_id: crypto.randomUUID(), session_id: sessionId, mssv: "00123", scanned_at_ms: current.session.opens_at_ms };
    const submit = (data, bearer = token) => esp(devices + "/scans", data, bearer);
    assert.equal((await submit(scan, secondToken)).body.code, "wrong_session");
    assert.equal((await submit({ ...scan, mssv: 123 })).body.code, "invalid_scan");
    assert.equal((await submit({ ...scan, mssv: "00000" })).body.code, "student_not_enrolled");
    assert.equal((await submit({ ...scan, scanned_at_ms: now + 30000 })).body.code, "clock_ahead");
    assert.equal((await submit({ ...scan, scanned_at_ms: now - 90000000 })).body.code, "scan_expired");
    assert.equal((await submit({ ...scan, scanned_at_ms: scan.scanned_at_ms - 1 })).body.code, "outside_session");

    const both = await Promise.all([success(submit(scan)), success(submit(scan))]);
    assert.deepEqual(both[0], both[1]);
    const receipt = both[0];
    assert.equal(receipt.outcome, "recorded");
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
    await success(teacher(attendance, { action: "close", sessionId }));
    const closed = db.prepare("SELECT closed FROM sessions WHERE id=?").bind(sessionId).first().closed;
    assert.equal((await success(esp(devices + "/session", null, token))).session, null);
    const queued = { ...scan, event_id: crypto.randomUUID(), mssv: "00125" };
    const delayed = await success(submit(queued));
    assert.equal(delayed.status, "late");
    assert.equal(delayed.outcome, "recorded");
    assert.ok(delayed.received_at_ms >= closed);
    assert.deepEqual(await success(submit(scan)), receipt);
    assert.equal((await submit({ ...queued, event_id: crypto.randomUUID(), mssv: "00126", scanned_at_ms: closed })).body.code, "outside_session");

    const { sessionId: following } = await success(create("MI1043", now + 120000, now + 180000));
    await success(teacher(admin, { action: "assign", roomId, sessionId: following }));
    assert.equal((await success(esp(devices + "/session", null, token))).session.id, following);
    assert.deepEqual(await success(submit(queued)), delayed);
    const snapshot = await success(teacher(attendance + "?course=" + courseId + "&session=" + sessionId));
    assert.equal(snapshot.members.find(member => member.mssv === "00125").status, "late");

    const rotated = await success(teacher(admin, { action: "issue", roomId, revision: 1 }));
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
