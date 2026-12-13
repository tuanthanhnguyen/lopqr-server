import type { Student } from "./attendance-types";

export function folded(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").trim().toLowerCase();
}
export function cleanMssv(raw: unknown) {
  return String(raw ?? "").trim().toUpperCase();
}
export function validMssv(s: string) {
  return /^[A-Z0-9][A-Z0-9._-]{1,31}$/.test(s);
}
export function validateRoster(data: unknown): Student[] {
  if (!Array.isArray(data) || data.length > 1000) throw new Error("Mỗi lần nhập tối đa 1.000 sinh viên.");
  const taken = new Set<string>();
  return data.map((r, i) => {
    const mssv = cleanMssv(r?.mssv);
    const name = String(r?.name ?? "").trim();
    const group = String(r?.group ?? "").trim();
    if (!validMssv(mssv) || !name || name.length > 100 || !group || group.length > 50) {
      throw new Error("Dòng sinh viên " + (i + 1) + " cần có MSSV hợp lệ, họ tên và lớp sinh viên.");
    }
    if (taken.has(mssv)) throw new Error("MSSV " + mssv + " xuất hiện hai lần trong danh sách nhập.");
    taken.add(mssv);
    return { mssv, name, group };
  });
}
export function splitTable(raw: string): string[][] {
  const source = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!source) return [];
  const first = source.split("\n")[0];
  const sep = first.includes("\t") ? "\t" : first.includes(";") ? ";" : ",";
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '"') {
      if (quoted && source[i+1] === '"') { cell += '"'; i++; } else quoted = !quoted;
    } else if (!quoted && c === sep) { row.push(cell.trim()); cell = ""; }
    else if (!quoted && c === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (quoted) throw new Error("Dấu ngoặc kép trong tệp CSV chưa được đóng.");
  row.push(cell.trim()); rows.push(row);
  return rows;
}
export function rowsToRoster(rows: unknown[][]) {
  const grid = rows.filter(row => row.some(c => c != null && String(c).trim()));
  if (!grid.length) return [];
  const headers = grid[0].map(c => folded(String(c ?? "")).replace(/[^a-z0-9]/g, ""));
  const fields = [["mssv", "masinhvien", "masosinhvien", "masv", "studentid"], ["hoten", "hovaten", "tensinhvien", "name"], ["lop", "lopsinhvien", "lopsv", "group", "class"]];
  const columns = fields.map(aliases => headers.findIndex(h => aliases.includes(h)));
  const named = columns.every(i => i >= 0);
  if (!named && columns.some(i => i >= 0)) throw new Error("Tiêu đề cần đủ ba cột MSSV, Họ tên và Lớp sinh viên.");
  const data = named ? grid.slice(1) : grid;
  const [a,b,c] = named ? columns : [0,1,2];
  return validateRoster(data.map(row => ({ mssv: row[a], name: row[b], group: row[c] })));
}

// Direct ID, explicit identity fields, then a single, unambiguous roster token.
export function resolveQr(raw: string, roster: string[]): string | null {
  const text = raw.trim();
  if (!text || text.length > 4096) return null;
  const known = new Set(roster);
  const id = cleanMssv(text);
  if (known.has(id)) return id;
  const fields = new Set(["mssv","studentid","studentcode","studentnumber","masosinhvien","masinhvien","masv","studentno"]);
  const key = (s: string) => folded(s).replace(/[^a-z0-9]/g, "");
  const explicit: string[] = [];
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      for (const [k,v] of Object.entries(obj)) if (fields.has(key(k))) explicit.push(cleanMssv(v));
    }
  } catch { /* Plain text and URLs are also valid. */ }
  try {
    const u = new URL(text);
    u.searchParams.forEach((v,k) => { if (fields.has(key(k))) explicit.push(cleanMssv(v)); });
  } catch { /* Most QR payloads are plain text. */ }
  if (explicit.length) return explicit.every(v => v === explicit[0]) && known.has(explicit[0]) ? explicit[0] : null;
  const tokens = text.toUpperCase().match(/[A-Z0-9._-]+/g) ?? [];
  const hits = Array.from(new Set(tokens.filter(t => known.has(t))));
  return hits.length === 1 ? hits[0] : null;
}
