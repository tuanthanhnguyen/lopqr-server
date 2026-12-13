import pg from "pg";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Parse PostgreSQL INT8 / BIGINT (OID 20) as JavaScript numbers so COUNT(*) and Unix ms timestamps match SQLite.
pg.types.setTypeParser(20, (val) => Number(val));

function toPgSql(sql) {
  let out = "";
  let idx = 1;
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += sql[++i];
      } else {
        inSingleQuote = !inSingleQuote;
      }
    } else if (ch === "?" && !inSingleQuote) {
      out += "$" + idx++;
    } else {
      out += ch;
    }
  }
  return out;
}

function normalizePgError(err) {
  if (err && typeof err === "object" && err.code === "23505") {
    const msg = String(err.message || "");
    if (!msg.includes("UNIQUE constraint")) {
      const wrapped = new Error("UNIQUE constraint: " + msg);
      wrapped.code = err.code;
      return wrapped;
    }
  }
  return err;
}

export async function openPostgresDatabase(
  connectionString,
  migrationsDir = fileURLToPath(new URL("../migrations-pg/", import.meta.url))
) {
  let ssl = false;
  if (process.env.PGSSLMODE === "disable") {
    ssl = false;
  } else if (
    process.env.PGSSLMODE === "require" ||
    connectionString.includes(".render.com") ||
    connectionString.includes("sslmode=require")
  ) {
    ssl = { rejectUnauthorized: false };
  }

  const pool = new pg.Pool({ connectionString, ssl });

  const files = readdirSync(migrationsDir)
    .filter((s) => /^\d+.*\.sql$/.test(s))
    .sort();

  const migClient = await pool.connect();
  try {
    await migClient.query("BEGIN");
    await migClient.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)"
    );
    const { rows: appliedRows } = await migClient.query("SELECT name FROM schema_migrations");
    const applied = new Set(appliedRows.map((r) => r.name));
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = readFileSync(resolve(migrationsDir, file), "utf8");
      await migClient.query(sql);
      await migClient.query("INSERT INTO schema_migrations (name, applied_at) VALUES ($1, $2)", [
        file,
        Date.now(),
      ]);
    }
    await migClient.query("COMMIT");
  } catch (err) {
    await migClient.query("ROLLBACK").catch(() => {});
    await pool.end().catch(() => {});
    throw err;
  } finally {
    migClient.release();
  }

  function prepare(sql, values = []) {
    return {
      _sql: sql,
      _values: values,
      bind: (...args) => prepare(sql, args),
      first: async () => {
        try {
          const res = await pool.query(toPgSql(sql), values);
          return res.rows[0] ?? null;
        } catch (err) {
          throw normalizePgError(err);
        }
      },
      all: async () => {
        try {
          const res = await pool.query(toPgSql(sql), values);
          return { results: res.rows };
        } catch (err) {
          throw normalizePgError(err);
        }
      },
      run: async () => {
        try {
          const res = await pool.query(toPgSql(sql), values);
          return { meta: { changes: res.rowCount ?? 0 } };
        } catch (err) {
          throw normalizePgError(err);
        }
      },
    };
  }

  return {
    prepare,
    close: () => pool.end(),
    batch: async (statements) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = [];
        for (const s of statements) {
          const res = await client.query(toPgSql(s._sql), s._values);
          out.push({ results: res.rows, meta: { changes: res.rowCount ?? 0 } });
        }
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw normalizePgError(err);
      } finally {
        client.release();
      }
    },
  };
}
