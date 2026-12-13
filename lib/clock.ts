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

export function preciseTime(n: number | null) { return n==null ? "—" : time(n,true)+"."+String(n%1000).padStart(3,"0"); }
