import http from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, extname, sep } from "node:path";
import { openDatabase } from "./db.mjs";
import { openPostgresDatabase } from "./db-pg.mjs";
import { serveApi } from "../built/api.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicOrigin = process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL || "";
const host = process.env.HOST || (publicOrigin ? "0.0.0.0" : "127.0.0.1");
const port = Number(process.env.PORT || 3000);
const base = new URL(publicOrigin || "http://localhost:" + port);
if (!["127.0.0.1", "localhost", "::1"].includes(host) && base.protocol !== "https:") {
  throw new Error("Set PUBLIC_ORIGIN to the HTTPS URL of your public reverse proxy.");
}

const db = process.env.DATABASE_URL
  ? await openPostgresDatabase(process.env.DATABASE_URL)
  : openDatabase(process.env.DATABASE_FILE || resolve(root, "data", "lopqr.sqlite"));

const assets = resolve(root, "built", "web");
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

const server = http.createServer(async (req, res) => {
  try {
    let origin = base.origin;
    // Local browser origins include both localhost and 127.0.0.1.
    if (!publicOrigin) {
      const allowed = ["localhost:" + port, "127.0.0.1:" + port, "[::1]:" + port];
      if (!allowed.includes(req.headers.host || "")) {
        res.writeHead(403).end();
        return;
      }
      origin = "http://" + req.headers.host;
    }
    const url = new URL(req.url || "/", origin);
    if (url.origin !== origin) {
      res.writeHead(400).end();
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (url.pathname === "/healthz" && ["GET", "HEAD"].includes(req.method || "")) {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : "ok");
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      const limit = url.pathname === "/api/account" ? 3000 : 500000;
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > limit) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const options = { method: req.method, headers: new Headers() };
      for (const name of ["content-type", "origin", "cookie", "sec-fetch-site", "authorization", "x-device-queue", "x-device-review"]) {
        const v = req.headers[name];
        if (typeof v === "string") options.headers.set(name, v);
      }
      if (req.method !== "GET" && req.method !== "HEAD") options.body = Buffer.concat(chunks);
      const fwd = publicOrigin ? req.headers["x-forwarded-for"] : undefined;
      const clientIp =
        (typeof fwd === "string" && fwd.split(",")[0]?.trim()) || req.socket.remoteAddress || "unknown";
      const reply = await serveApi(new Request(url, options), db, null, clientIp, process.env.ADMIN_USERNAMES);
      res.writeHead(reply.status, Object.fromEntries(reply.headers.entries()));
      res.end(await reply.text());
      return;
    }
    if (!["GET", "HEAD"].includes(req.method || "")) {
      res.writeHead(405).end();
      return;
    }
    const path = resolve(assets, "." + decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
    if (!path.startsWith(assets + sep) || !existsSync(path) || !statSync(path).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": mime[extname(path)] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : readFileSync(path));
  } catch (e) {
    console.error("Request failed", e instanceof Error ? e.name : "Error");
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.listen(port, host, () => console.log("LopQR: " + base.origin));
const stop = () =>
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
