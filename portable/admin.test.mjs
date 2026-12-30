import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "./db.mjs";
import { serveApi } from "../built/api.mjs";

const base = "https://lopqr.example";
const account = "/api/account";
const book = "/api/attendance";
const cameras = "/api/cameras";
const adminApi = "/api/admin";

function client(db, adminEnv) {
  let cookie = "";
  return {
    async request(path, body, extra = {}) {
      const options = body ? { method: "POST", body: JSON.stringify(body) } : {};
      const response = await serveApi(
        new Request(base + path, {
          ...options,
          headers: { "Content-Type": "application/json", Origin: base, Cookie: cookie, ...extra },
        }),
        db,
        null,
        "admin-test",
        adminEnv
      );
      const setCookie = response.headers.get("set-cookie");
      if (setCookie) cookie = setCookie.split(";")[0];
      return { status: response.status, data: await response.json() };
    },
    getCookie: () => cookie,
  };
}

const creds = (username, password = "sample phrase for admin testing") => ({
  action: "register",
  username,
  password,
});

test("first user becomes admin automatically when ADMIN_USERNAMES is unset, and ADMIN_USERNAMES overrides", async () => {
  const db = openDatabase(":memory:");
  try {
    const first = client(db);
    const second = client(db);

    const r1 = await first.request(account, creds("first.admin"));
    assert.equal(r1.status, 200);
    assert.equal(r1.data.user.role, "admin");

    const r2 = await second.request(account, creds("normal.teacher"));
    assert.equal(r2.status, 200);
    assert.equal(r2.data.user.role, "instructor");

    // Non-admin is forbidden from /api/admin.
    assert.equal((await second.request(adminApi)).status, 403);
    assert.equal((await second.request(adminApi, { action: "purge_samples" })).status, 403);

    // Admin can access /api/admin.
    const overview = await first.request(adminApi);
    assert.equal(overview.status, 200);
    assert.equal(overview.data.stats.accounts, 2);
    assert.equal(overview.data.stats.admins, 1);

    // Verify no secret fields leak in overview payload.
    const serialized = JSON.stringify(overview.data);
    assert.ok(!serialized.includes("password_hash"));
    assert.ok(!serialized.includes("token_hash"));

    // ADMIN_USERNAMES promotes second user dynamically.
    const promoted = await second.request(account, null);
    assert.equal(promoted.data.user.role, "instructor");
    const envClient = client(db, "normal.teacher");
    await envClient.request(account, { action: "login", username: "normal.teacher", password: "sample phrase for admin testing" });
    assert.equal((await envClient.request(account)).data.user.role, "admin");
    assert.equal((await envClient.request(adminApi)).status, 200);
  } finally {
    db.close();
  }
});

test("sysadmin role changes, password reset, sample purge, and cascade deletions", async () => {
  const db = openDatabase(":memory:");
  try {
    const rootAdmin = client(db);
    const teacher = client(db);
    const helper = client(db);

    await rootAdmin.request(account, creds("root.admin"));
    await teacher.request(account, creds("teacher.one"));
    await helper.request(account, creds("teacher.two"));

    // Role management guards: cannot self-demote or demote last admin.
    assert.equal((await rootAdmin.request(adminApi, { action: "set_role", username: "root.admin", role: "instructor" })).status, 400);
    assert.equal((await rootAdmin.request(adminApi, { action: "delete_account", username: "root.admin" })).status, 400);

    // Promote teacher.one to admin, then demote back.
    const prom = await rootAdmin.request(adminApi, { action: "set_role", username: "teacher.one", role: "admin" });
    assert.equal(prom.status, 200);
    assert.equal((await teacher.request(account)).data.user.role, "admin");
    assert.equal((await rootAdmin.request(adminApi, { action: "set_role", username: "teacher.one", role: "instructor" })).status, 200);
    assert.equal((await teacher.request(account)).data.user.role, "instructor");

    // Reset teacher.two password: old cookie is invalidated, new password logs in.
    const oldCookie = helper.getCookie();
    const resetRes = await rootAdmin.request(adminApi, {
      action: "reset_password",
      username: "teacher.two",
      password: "brand new secure password 123",
    });
    assert.equal(resetRes.status, 200);
    assert.equal((await helper.request(book, null, { Cookie: oldCookie })).status, 401);
    assert.equal((await helper.request(account, { action: "login", username: "teacher.two", password: "brand new secure password 123" })).status, 200);

    // Seed a legacy sample course (sample=1) alongside a real course (sample=0) and a shared room.
    const now = Date.now();
    db.prepare("INSERT INTO courses(id,owner,code,title,sample,created) VALUES(?,?,?,?,1,?)")
      .bind("sample-1", (await db.prepare("SELECT owner FROM instructor_accounts WHERE username=?").bind("teacher.one").first()).owner, "MI1041", "Lớp mẫu cũ", now)
      .run();
    db.prepare("INSERT INTO students(course_id,mssv,name,student_group) VALUES(?,?,?,?)")
      .bind("sample-1", "20260001", "Mẫu A", "ET1").run();
    db.prepare("INSERT INTO sessions(id,course_id,starts,late) VALUES(?,?,?,?)")
      .bind("sess-sample-1", "sample-1", now, now + 60000).run();
    db.prepare("INSERT INTO session_students(session_id,mssv,name,student_group) VALUES(?,?,?,?)")
      .bind("sess-sample-1", "20260001", "Mẫu A", "ET1").run();

    const realCourse = await teacher.request(book, {
      action: "create",
      code: "IT3080",
      title: "Mạng máy tính",
      students: [{ mssv: "20261111", name: "Sinh viên thật", group: "IT1" }],
      hours: { starts: now - 1000, late: now + 600000 },
    });
    assert.equal(realCourse.status, 200);

    const roomCreated = await teacher.request(cameras, { action: "create", label: "B1-202" });
    assert.equal(roomCreated.status, 200);
    const roomId = roomCreated.data.roomId;

    // Pair room via quick-pairing code, record clean telemetry, then revoke via sysadmin and verify telemetry resets.
    const pairRes = await teacher.request(cameras, { action: "pair", roomId, revision: 0 });
    assert.equal(pairRes.status, 200);
    const claimReply = await serveApi(
      new Request(base + "/api/v1/device/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-Queue": "0", "X-Device-Review": "0" },
        body: JSON.stringify({ code: pairRes.data.code }),
      }),
      db, null, "admin-test"
    );
    assert.equal(claimReply.status, 200);
    const { token: roomToken } = await claimReply.json();
    const ovPaired = await rootAdmin.request(adminApi);
    const pairedRoom = ovPaired.data.rooms.find(r => r.id === roomId);
    assert.equal(pairedRoom.online, true);
    assert.equal(pairedRoom.pendingCount, 0);
    assert.equal(pairedRoom.reviewCount, 0);
    assert.ok(pairedRoom.lastCleanAt > 0);

    const revRes = await rootAdmin.request(adminApi, { action: "revoke_room_token", roomId });
    assert.equal(revRes.status, 200);
    const ovRevoked = await rootAdmin.request(adminApi);
    const revokedRoom = ovRevoked.data.rooms.find(r => r.id === roomId);
    assert.equal(revokedRoom.issuedAt, null);
    assert.equal(revokedRoom.online, false);
    assert.equal(revokedRoom.lastSeenAt, null);
    assert.equal(revokedRoom.lastCleanAt, null);
    assert.equal(revokedRoom.pendingCount, null);
    assert.equal(revokedRoom.reviewCount, null);
    const postRevokePing = await serveApi(
      new Request(base + "/api/v1/device/session", { headers: { Authorization: "Bearer " + roomToken } }),
      db, null, "admin-test"
    );
    assert.equal(postRevokePing.status, 401);

    // Overview detects 1 sample course.
    const ovBefore = await rootAdmin.request(adminApi);
    assert.equal(ovBefore.data.stats.sampleCourses, 1);
    assert.equal(ovBefore.data.stats.courses, 2);

    // Purge sample courses removes sample-1 and preserves real IT3080.
    const purge = await rootAdmin.request(adminApi, { action: "purge_samples" });
    assert.equal(purge.status, 200);
    assert.equal(purge.data.purgedCourses, 1);

    const ovAfterPurge = await rootAdmin.request(adminApi);
    assert.equal(ovAfterPurge.data.stats.sampleCourses, 0);
    assert.equal(ovAfterPurge.data.stats.courses, 1);
    assert.equal(ovAfterPurge.data.courses[0].code, "IT3080");

    // Admin can delete any room even if created by another instructor.
    const delRoom = await rootAdmin.request(adminApi, { action: "delete_room", roomId });
    assert.equal(delRoom.status, 200);
    assert.equal(delRoom.data.deleted, roomId);

    // Admin can delete teacher.one account and cascade their real course & sessions.
    const delAcc = await rootAdmin.request(adminApi, { action: "delete_account", username: "teacher.one" });
    assert.equal(delAcc.status, 200);
    const ovAfterAcc = await rootAdmin.request(adminApi);
    assert.equal(ovAfterAcc.data.stats.accounts, 2);
    assert.equal(ovAfterAcc.data.stats.courses, 0);
    assert.equal(ovAfterAcc.data.stats.sessions, 0);
  } finally {
    db.close();
  }
});
