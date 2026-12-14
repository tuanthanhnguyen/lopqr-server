import { CAMERA_STALE_MS } from "./attendance-types";
import type { CameraSyncInfo } from "./attendance-types";

export { CAMERA_STALE_MS };
export type { CameraSyncInfo };

const zone = "Asia/Ho_Chi_Minh";
const clock = new Intl.DateTimeFormat("vi-VN", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const day = new Intl.DateTimeFormat("vi-VN", { timeZone: zone, day: "2-digit", month: "2-digit", year: "numeric" });
export function time(n?: number | null, seconds = false) { if (n == null) return "—"; const t=clock.format(n); return seconds ? t : t.slice(0,5); }
export function date(n: number) { return day.format(n); }
export function formTime(n: number) { return new Date(n+7*3600000).toISOString().slice(0,16); }
export function fromForm(s: string) { return Date.parse(s+":00+07:00"); }
export function effectiveClose(s: { closed: number | null; closesAt?: number | null }): number | null {
  const closesAt = s.closesAt ?? null;
  if (s.closed !== null && closesAt !== null) return Math.min(s.closed, closesAt);
  return s.closed ?? closesAt;
}
export function phase(s: { closed: number | null; closesAt?: number | null; starts: number }, now: number): "open" | "scheduled" | "closed" {
  const end = effectiveClose(s);
  if (end !== null && now >= end) return "closed";
  return now < s.starts ? "scheduled" : "open";
}

export type CameraRoomSyncFields = {
  issuedAt: number | null;
  lastSeenAt: number | null;
  lastCleanAt: number | null;
  pendingCount: number | null;
  reviewCount: number | null;
};

export function isCameraOnline(
  room: { issuedAt?: number | null; lastSeenAt: number | null } | null | undefined,
  now: number
): boolean {
  if (!room || now <= 0 || room.issuedAt === null || room.lastSeenAt === null) return false;
  return (now - room.lastSeenAt) <= CAMERA_STALE_MS;
}

export function computeCameraSync(
  room: CameraRoomSyncFields | null,
  session: { starts: number; closed: number | null; closesAt?: number | null },
  now: number
): CameraSyncInfo | null {
  if (!room) return null;
  const p = phase(session, now);
  const end = effectiveClose(session);
  const online = isCameraOnline(room, now);
  const base = {
    online,
    lastSeenAt: room.lastSeenAt,
    lastCleanAt: room.lastCleanAt,
    pendingCount: room.pendingCount,
    reviewCount: room.reviewCount,
  };
  if (room.issuedAt == null) {
    return { state: "unpaired", ...base, flagged: p !== "scheduled" };
  }
  if ((room.pendingCount ?? 0) > 0) {
    return { state: "pending", ...base, flagged: true };
  }
  if ((room.reviewCount ?? 0) > 0) {
    return { state: "review", ...base, flagged: true };
  }
  if (p === "closed") {
    const clean = room.lastCleanAt !== null && end !== null && room.lastCleanAt >= end;
    return { state: clean ? "clean" : "stale", ...base, flagged: !clean };
  }
  if (p === "open") {
    const clean = room.lastCleanAt !== null && (now - room.lastCleanAt) <= CAMERA_STALE_MS;
    return { state: clean ? "clean" : "stale", ...base, flagged: !clean };
  }
  const clean = room.lastCleanAt !== null && (now - room.lastCleanAt) <= CAMERA_STALE_MS;
  return { state: clean ? "clean" : "stale", ...base, flagged: false };
}

export function preciseTime(n: number | null) { return n==null ? "—" : time(n,true)+"."+String(n%1000).padStart(3,"0"); }
