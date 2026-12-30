import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import pg from "pg";
import { openDatabase } from "./db.mjs";
import { openPostgresDatabase } from "./db-pg.mjs";
import { serveApi } from "../built/api.mjs";

async function race(db) {
  const token = "lqr_cam_" + "a".repeat(64);
  const hash = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  await db.batch([
    db.prepare("INSERT INTO camera_rooms(id,owner,label,token_hash) VALUES('r','teacher','R',?)").bind(hash),
    db.prepare("INSERT INTO courses(id,owner,code,title,created) VALUES('c','teacher','C','Test',?)").bind(now),
    db.prepare("INSERT INTO sessions(id,course_id,room_id,starts,late) VALUES('s','c','r',?,?)").bind(now, now + 60000),
    db.prepare("INSERT INTO session_students(session_id,mssv,name,student_group) VALUES('s','AA','A','1'),('s','BB','B','1')"),
  ]);

  // Force both requests past the receipt lookup before either transaction runs.
  const gate = Promise.withResolvers();
  let arrivals = 0;
  const concurrent = { ...db, async batch(statements) {
    if (++arrivals === 2) gate.resolve();
    await gate.promise;
    return db.batch(statements);
  }};
  const event_id = crypto.randomUUID();
  async function submit(mssv) {
    const req = new Request("https://example.org/api/v1/device/scans", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ scans: [{ event_id, mssv, scanned_at_ms: now }] }),
    });
    const response = await serveApi(req, concurrent, null, "test");
    assert.equal(response.status, 200);
    return (await response.json()).results[0];
  }
  const results = await Promise.all([submit("AA"), submit("BB")]);
  assert.deepEqual(results.map(r => r.outcome ?? r.code).sort(), ["event_conflict", "recorded"]);
  const winner = await db.prepare("SELECT mssv FROM camera_scan_events").first();
  assert.deepEqual((await db.prepare("SELECT mssv FROM session_students WHERE scanned IS NOT NULL").all()).results.map(r => r.mssv), [winner.mssv]);
  assert.deepEqual(await submit(winner.mssv), results.find(r => r.outcome === "recorded"));
}

test("UUID conflict rolls back the losing attendance write (SQLite)", async () => {
  const db = openDatabase(":memory:");
  try { await race(db); } finally { db.close(); }
});

const url = process.env.LOPQR_TEST_POSTGRES_URL;
test("UUID conflict rolls back the losing attendance write (PostgreSQL)", { skip: !url }, async () => {
  const schema = "scan_test_" + crypto.randomUUID().replaceAll("-", "");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("CREATE SCHEMA " + schema);
    const isolated = new URL(url);
    isolated.searchParams.set("options", "-c search_path=" + schema);
    const db = await openPostgresDatabase(isolated.href);
    try { await race(db); } finally { await db.close(); }
  } finally {
    await client.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await client.end();
  }
});
