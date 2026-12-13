"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, CalendarClock, Camera, Check, Copy, DoorOpen, KeyRound, Lock, Pencil, Plus, QrCode, Search, Settings2, Trash2, Wifi } from "lucide-react";
import type { CameraRoom, DeviceSetupConfig } from "../../lib/camera-device";
import type { Snapshot } from "../../lib/attendance-types";
import { ApiError, api, qrImageInfo } from "../../lib/browser-tools";
import { date, effectiveClose, time } from "../../lib/clock";
import { folded } from "../../lib/roster";
import { LiveBadge, Modal } from "./ui";

const adminPath = "/api/cameras";
const apiPath = "/api/v1/device";
const defaultKey = "lopqr";
const previewToken = "lqr_cam_" + "0".repeat(64);

type EspOptions = {
  ssid: string;
  wifipass: string;
  flash: string;
  vflip: "" | "0" | "1";
  hmirror: "" | "0" | "1";
  cd: string;
  ntp: string;
};

function escapePipeField(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

function parseEspSetupConfig(includeEspCfg: boolean, esp: EspOptions): DeviceSetupConfig | undefined {
  if (!includeEspCfg) return undefined;
  const cfg: DeviceSetupConfig = {};
  if (esp.flash.trim() !== "") {
    const f = Number(esp.flash);
    if (!Number.isInteger(f) || f < 0 || f > 255) {
      throw new Error("Độ sáng đèn Flash cần là số nguyên từ 0 đến 255.");
    }
    cfg.flash = f;
  }
  if (esp.vflip === "0" || esp.vflip === "1") cfg.vflip = Number(esp.vflip) as 0 | 1;
  if (esp.hmirror === "0" || esp.hmirror === "1") cfg.hmirror = Number(esp.hmirror) as 0 | 1;
  if (esp.cd.trim() !== "") {
    const cd = Number(esp.cd);
    if (!Number.isInteger(cd) || cd < 500 || cd > 30000) {
      throw new Error("Thời gian chống quét trùng cần từ 500 đến 30000 ms.");
    }
    cfg.cd = cd;
  }
  const ntp = esp.ntp.trim();
  if (ntp) {
    if (ntp.length > 64 || /\s/.test(ntp)) {
      throw new Error("Máy chủ NTP cần dài 1–64 ký tự và không chứa khoảng trắng.");
    }
    cfg.ntp = ntp;
  }
  return Object.keys(cfg).length > 0 ? cfg : undefined;
}

function buildQuickPairingPayload(
  code: string,
  opts: { includeWifi: boolean; ssid: string; wifipass: string; includeOrigin: boolean; origin: string }
) {
  if (!opts.includeWifi && !opts.includeOrigin) {
    return "LQR1:" + code;
  }
  const ssid = opts.includeWifi ? escapePipeField(opts.ssid) : "";
  const pass = opts.includeWifi ? escapePipeField(opts.wifipass) : "";
  const parts = ["LQR1", code, ssid, pass];
  if (opts.includeOrigin) parts.push(escapePipeField(opts.origin));
  const payload = parts.join("|");
  if (new TextEncoder().encode(payload).length > 500) {
    throw new Error("Cấu hình QR vượt 500 byte. Hãy rút ngắn tên hoặc mật khẩu Wi-Fi.");
  }
  return payload;
}

function pairingJson(
  key: string,
  extra: string,
  baseUrl: string,
  roomId: string,
  token: string,
  opts: { includeWifi: boolean; includeEspCfg: boolean; esp: EspOptions }
) {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(key) || key === "constructor" || key === "prototype") {
    throw new Error("Tên trường chứa cấu hình cần có 1–32 ký tự, bắt đầu bằng một chữ cái.");
  }
  let fields: Record<string, unknown>;
  try {
    fields = JSON.parse(extra);
  } catch {
    throw new Error("Các trường bổ sung cần là một đối tượng JSON hợp lệ.");
  }
  if (!fields || typeof fields !== "object" || Array.isArray(fields) ||
    ["__proto__", "constructor", "prototype", key].some(name => Object.hasOwn(fields, name))) {
    throw new Error("Các trường bổ sung cần là một đối tượng JSON và dùng tên khác trường chứa cấu hình.");
  }
  const merged: Record<string, unknown> = { ...fields };
  if (opts.includeWifi) {
    const ssid = opts.esp.ssid.trim();
    if (!ssid) throw new Error("Hãy nhập tên Wi-Fi (SSID) hoặc tắt tùy chọn gửi Wi-Fi.");
    merged.SSID = ssid;
    if (opts.esp.wifipass) merged.wifipass = opts.esp.wifipass;
  }
  const cfg = parseEspSetupConfig(opts.includeEspCfg, opts.esp);
  if (cfg) {
    if (cfg.flash !== undefined) merged.flash = cfg.flash;
    if (cfg.vflip !== undefined) merged.vflip = cfg.vflip;
    if (cfg.hmirror !== undefined) merged.hmirror = cfg.hmirror;
    if (cfg.cd !== undefined) merged.cd = cfg.cd;
    if (cfg.ntp !== undefined) merged.ntp = cfg.ntp;
  }
  const value = JSON.stringify({
    ...merged,
    [key]: { v: 1, base_url: baseUrl, room_id: roomId, token },
  }).replace(/[^\x20-\x7E]/g, char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
  if (value.length > 500) throw new Error("Cấu hình QR vượt 500 byte. Hãy rút ngắn tên Wi-Fi hoặc phần trường bổ sung.");
  return value;
}

function Pairing({ room, done, close }: { room: CameraRoom; done: () => void; close: () => void }) {
  const [includeWifi, setIncludeWifi] = useState(false);
  const [includeEspCfg, setIncludeEspCfg] = useState(false);
  const [includeCustomOrigin, setIncludeCustomOrigin] = useState(false);
  const [useLegacyJson, setUseLegacyJson] = useState(false);
  const [key, setKey] = useState(defaultKey);
  const [extra, setExtra] = useState("{}");
  const [esp, setEsp] = useState<EspOptions>({ ssid: "", wifipass: "", flash: "", vflip: "", hmirror: "", cd: "", ntp: "" });
  const [payload, setPayload] = useState("");
  const [pairCode, setPairCode] = useState("");
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [qrMeta, setQrMeta] = useState<{ modules: number; version: number } | null>(null);
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function pair(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (useLegacyJson) {
        const baseUrl = location.origin + apiPath;
        const preview = pairingJson(key, extra, baseUrl, room.id, previewToken, { includeWifi, includeEspCfg, esp });
        await qrImageInfo(preview, { ecc: "L", dark: "#000000" });
        const { token } = await api<{ token: string }>(adminPath, { action: "issue", roomId: room.id, revision: room.revision });
        const json = pairingJson(key, extra, baseUrl, room.id, token, { includeWifi, includeEspCfg, esp });
        const rendered = await qrImageInfo(json, { ecc: "L", dark: "#000000" });
        setPayload(json);
        setPairCode("");
        setExpiresAt(null);
        setQrMeta({ modules: rendered.modules, version: rendered.version });
        setImage(rendered.url);
        done();
      } else {
        const ssid = esp.ssid.trim();
        if (includeWifi && !ssid) {
          throw new Error("Hãy nhập tên Wi-Fi (SSID) hoặc tắt tùy chọn gửi Wi-Fi.");
        }
        const config = parseEspSetupConfig(includeEspCfg, esp);
        // Validate length before generating server pairing code.
        buildQuickPairingPayload("0".repeat(16), {
          includeWifi,
          ssid,
          wifipass: esp.wifipass,
          includeOrigin: includeCustomOrigin,
          origin: location.origin,
        });
        const issued = await api<{ code: string; expiresAt: number }>(adminPath, {
          action: "pair",
          roomId: room.id,
          revision: room.revision,
          ...(config ? { config } : {}),
        });
        const text = buildQuickPairingPayload(issued.code, {
          includeWifi,
          ssid,
          wifipass: esp.wifipass,
          includeOrigin: includeCustomOrigin,
          origin: location.origin,
        });
        const rendered = await qrImageInfo(text, { ecc: "L", dark: "#000000" });
        setPayload(text);
        setPairCode(issued.code);
        setExpiresAt(issued.expiresAt);
        setQrMeta({ modules: rendered.modules, version: rendered.version });
        setImage(rendered.url);
        done();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copyPayload() {
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* fallback: textarea is selectable */
    }
  }

  return <Modal title={room.issuedAt === null ? "Ghép camera phòng học" : "Cấp lại mã truy cập camera"}
    subtitle={room.label} onClose={() => { if (!busy) close(); }}>
    <form onSubmit={pair}>
      <div className="modal-body camera-pair">
        {payload ? <>
          <p>{pairCode
            ? "Đưa mã QR gọn này trước ống kính camera đang ở Setup Mode. Camera sẽ tự đổi mã dùng 1 lần lấy khóa phòng vĩnh viễn qua HTTPS."
            : "Đưa mã QR JSON này trước ống kính camera khi thiết bị đang ở chế độ cài đặt (Setup Mode). Mã chứa khóa xác thực phòng và chỉ hiển thị một lần tại đây."}</p>
          {image && <img className="camera-setup-qr" src={image} alt="Mã QR cài đặt camera" />}
          {qrMeta && <div className="pair-qr-meta">
            <span className={"pill " + (qrMeta.version <= 3 ? "sync-clean" : qrMeta.version <= 6 ? "sync-warn" : "sync-danger")}>
              QR V{qrMeta.version} · {qrMeta.modules}×{qrMeta.modules} ô{qrMeta.version <= 2 ? " · Quét tức thì" : qrMeta.version >= 8 ? " · Rất dày (chậm)" : ""}
            </span>
            {expiresAt && <span className="pill phase-closed">Dùng 1 lần · Hết hạn {time(expiresAt)}</span>}
          </div>}
          <div className="field">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>{pairCode ? "Chuỗi ghép nhanh" : "JSON cài đặt"}</span>
              <button type="button" className="text-btn" onClick={() => void copyPayload()}>
                {copied ? <><Check size={14} /> Đã sao chép</> : <><Copy size={14} /> Sao chép</>}
              </button>
            </div>
            <textarea className="camera-json" rows={pairCode ? 2 : 4} readOnly value={payload} onFocus={event => event.target.select()} />
          </div>
        </> : <>
          <p>{room.issuedAt === null
            ? "Mặc định tạo mã QR ghép nhanh dùng 1 lần (21×21 ô, siêu gọn để ESP32-CAM quét tức thì). Khóa phòng vĩnh viễn được cấp qua HTTPS và không hiển thị lên màn hình."
            : "Mặc định tạo mã ghép nhanh dùng 1 lần (21×21 ô). Mã cũ của phòng chỉ bị thay thế khi camera mới xác thực mã này thành công."}</p>

          <div className="pair-toggle-card">
            <label className="pair-toggle-head">
              <input type="checkbox" checked={includeWifi} onChange={e => setIncludeWifi(e.target.checked)} />
              <Wifi size={15} />
              <span>Kèm Wi-Fi trong mã QR</span>
            </label>
            {includeWifi && <div className="pair-toggle-body">
              <div className="pair-warn" role="note">
                <AlertTriangle size={15} />
                <span>Nhúng Wi-Fi làm mã QR dày hơn (tăng từ V1 21×21 lên V3–V5, quét chậm hơn) và lưu mật khẩu dạng rõ trong QR. Chỉ bật khi camera chưa có Wi-Fi.</span>
              </div>
              <div className="field-grid">
                <label className="field">Tên Wi-Fi (SSID)
                  <input required={includeWifi} maxLength={64} placeholder="VD: HUST_Classroom" value={esp.ssid} onChange={e => setEsp({ ...esp, ssid: e.target.value })} />
                </label>
                <label className="field">Mật khẩu Wi-Fi
                  <input type="password" maxLength={64} placeholder="Để trống nếu mạng mở" value={esp.wifipass} onChange={e => setEsp({ ...esp, wifipass: e.target.value })} />
                </label>
              </div>
            </div>}
          </div>

          <div className="pair-toggle-card">
            <label className="pair-toggle-head">
              <input type="checkbox" checked={includeEspCfg} onChange={e => setIncludeEspCfg(e.target.checked)} />
              <Settings2 size={15} />
              <span>Tùy chỉnh cấu hình ESP32 (Flash, lật ảnh, chống trùng, NTP)</span>
            </label>
            {includeEspCfg && <div className="pair-toggle-body">
              <div className="pair-warn" role="note">
                <AlertTriangle size={15} />
                <span>{useLegacyJson
                  ? "Ở chế độ JSON cũ, các trường này làm mã QR dày hơn đáng kể. Chỉnh sai vflip/hmirror hoặc độ sáng Flash quá cao có thể khiến camera khó đọc mã."
                  : "Trong chế độ ghép nhanh, cấu hình này được gửi qua HTTPS nên không làm phình mã QR. Tuy nhiên, chỉnh sai vflip/hmirror hoặc Flash quá sáng có thể làm giảm khả năng quét."}</span>
              </div>
              <div className="field-grid">
                <label className="field">Đèn Flash (0–255)
                  <input type="number" min={0} max={255} placeholder="Mặc định: 12" value={esp.flash} onChange={e => setEsp({ ...esp, flash: e.target.value })} />
                </label>
                <label className="field">Chống quét trùng (ms)
                  <input type="number" min={500} max={30000} placeholder="Mặc định: 3000" value={esp.cd} onChange={e => setEsp({ ...esp, cd: e.target.value })} />
                </label>
              </div>
              <div className="field-grid">
                <label className="field">Lật dọc (vflip)
                  <select value={esp.vflip} onChange={e => setEsp({ ...esp, vflip: e.target.value as EspOptions["vflip"] })}>
                    <option value="">Giữ nguyên trên thiết bị</option>
                    <option value="1">Bật (1)</option>
                    <option value="0">Tắt (0)</option>
                  </select>
                </label>
                <label className="field">Lật ngang (hmirror)
                  <select value={esp.hmirror} onChange={e => setEsp({ ...esp, hmirror: e.target.value as EspOptions["hmirror"] })}>
                    <option value="">Giữ nguyên trên thiết bị</option>
                    <option value="1">Bật (1)</option>
                    <option value="0">Tắt (0)</option>
                  </select>
                </label>
              </div>
              <label className="field">Máy chủ NTP (tùy chọn)
                <input maxLength={64} placeholder="Mặc định: pool.ntp.org" value={esp.ntp} onChange={e => setEsp({ ...esp, ntp: e.target.value })} />
              </label>
            </div>}
          </div>

          {!useLegacyJson && <div className="pair-toggle-card">
            <label className="pair-toggle-head">
              <input type="checkbox" checked={includeCustomOrigin} onChange={e => setIncludeCustomOrigin(e.target.checked)} />
              <DoorOpen size={15} />
              <span>Nhúng địa chỉ máy chủ tùy chỉnh vào QR</span>
            </label>
            {includeCustomOrigin && <div className="pair-toggle-body">
              <div className="pair-warn" role="note">
                <AlertTriangle size={15} />
                <span>Làm mã QR dày hơn (tăng từ V1 lên V3+). Chỉ bật nếu camera chưa cấu hình origin tới <code>{location.origin}</code>.</span>
              </div>
            </div>}
          </div>}

          <div className="pair-toggle-card">
            <label className="pair-toggle-head">
              <input type="checkbox" checked={useLegacyJson} onChange={e => setUseLegacyJson(e.target.checked)} />
              <QrCode size={15} />
              <span>Chế độ JSON đầy đủ cũ (firmware cũ / trường JSON tùy biến)</span>
            </label>
            {useLegacyJson && <div className="pair-toggle-body">
              <div className="pair-warn danger" role="note">
                <AlertTriangle size={15} />
                <span>Cảnh báo: Chế độ JSON cũ tạo mã QR rất dày (Version 10–13, 57×57 đến 69×69 ô) khiến ESP32-CAM quét chậm, hiển thị khóa vĩnh viễn lên màn hình và vô hiệu hóa mã hiện tại ngay lập tức.</span>
              </div>
              <label className="field"><span>Trường chứa cấu hình</span><input required maxLength={32} value={key}
                onChange={event => setKey(event.target.value)} /></label>
              <label className="field"><span>Các trường JSON bổ sung</span><textarea className="camera-json" rows={3} maxLength={1000}
                value={extra} onChange={event => setExtra(event.target.value)} /></label>
            </div>}
          </div>
        </>}
        {error && <p role="alert" className="form-error">{error}</p>}
      </div>
      <div className="modal-footer">
        <button type="button" className={payload ? "btn primary" : "btn"} disabled={busy} onClick={close}>{payload ? "Xong" : "Quay lại"}</button>
        {!payload && <button type="submit" className="btn primary" disabled={busy}><QrCode />{busy ? "Đang tạo…" : "Tạo QR cài đặt"}</button>}
      </div>
    </form>
  </Modal>;
}

function issueCodeLabel(code: string) {
  switch (code) {
    case "no_active_session": return "Không có lớp đang mở trong phòng lúc quét";
    case "student_not_enrolled": return "MSSV không thuộc danh sách lớp đang mở";
    case "outside_session": return "Ngoài khung giờ điểm danh của buổi học";
    case "scan_expired": return "Lượt quét quá hạn 24 giờ";
    case "clock_ahead": return "Đồng hồ camera chạy nhanh so với máy chủ";
    case "event_conflict": return "Trùng event_id với một lượt quét khác";
    case "invalid_scan": return "Dữ liệu lượt quét không hợp lệ";
    case "wrong_session": return "Buổi học không gắn với phòng này";
    default: return code;
  }
}

function roomCacheStatus(room: CameraRoom) {
  if (room.issuedAt === null) return { tone: "sync-warn", label: "Chưa ghép camera" };
  const pending = room.pendingCount ?? 0;
  const review = room.reviewCount ?? 0;
  if (pending > 0 && review > 0) return { tone: "sync-danger", label: "Còn " + pending + " chờ gửi · " + review + " lượt lỗi" };
  if (review > 0) return { tone: "sync-danger", label: "Có " + review + " lượt lỗi" };
  if (pending > 0) return { tone: "sync-warn", label: "Còn " + pending + " lượt chờ gửi" };
  if (room.lastSeenAt === null) return { tone: "phase-closed", label: "Chưa kết nối" };
  if (room.pendingCount === 0 && room.reviewCount === 0) return { tone: "sync-clean", label: "Đồng bộ sạch" };
  return { tone: "phase-closed", label: "Chưa báo cáo cache" };
}

export default function CameraDevices({ data, now, onExpired, onRoomsChange }: { data: Snapshot; now: number; onExpired: () => void; onRoomsChange?: () => void }) {
  const [rooms, setRooms] = useState<CameraRoom[] | null>(null);
  const [selected, setSelected] = useState("");
  const [label, setLabel] = useState("");
  const [roomQuery, setRoomQuery] = useState("");
  const [renameText, setRenameText] = useState("");
  const [error, setError] = useState("");
  const [modalError, setModalError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"pair" | "revoke" | "rename" | "delete" | null>(null);

  const refresh = useCallback(async () => {
    try {
      setRooms((await api<{ rooms: CameraRoom[] }>(adminPath)).rooms);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onExpired();
      else setError((err as Error).message);
    }
  }, [onExpired]);
  const scheduleKey = data.sessions.map(s => [s.id, s.roomId || "", s.starts, s.closesAt ?? "", s.closed ?? ""].join(":")).sort().join(",");
  const telemetryKey = data.rooms.map(r => [r.id, r.lastSeenAt ?? "", r.lastCleanAt ?? "", r.pendingCount ?? "", r.reviewCount ?? ""].join(":")).join("|");
  useEffect(() => { void refresh(); }, [refresh, scheduleKey, telemetryKey]);

  const filteredRooms = (rooms ?? []).filter(r => folded(r.label).includes(folded(roomQuery)));
  const room = rooms?.find(item => item.id === selected) ?? filteredRooms[0] ?? rooms?.[0];
  const schedule = room?.schedule ?? [];

  async function change(body: Record<string, unknown>, success: string, fromModal = false) {
    setBusy(true);
    if (fromModal) setModalError(""); else setError("");
    setMessage("");
    try {
      const result = await api<{ roomId?: string; deleted?: string }>(adminPath, body);
      if (result.roomId) setSelected(result.roomId);
      else if (result.deleted) setSelected("");
      if ("label" in body && body.action === "create") setLabel("");
      setDialog(null);
      await refresh();
      onRoomsChange?.();
      setMessage(success);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onExpired();
      else {
        const msg = (err as Error).message;
        if (fromModal) setModalError(msg); else setError(msg);
        if (err instanceof ApiError && err.status === 409) await refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return <div className="camera-devices">
    <section className="panel">
      <div className="panel-head"><h2><DoorOpen />Danh sách phòng học</h2><span className="muted" style={{ fontSize: ".8rem" }}>{rooms ? rooms.length + " phòng" : ""}</span></div>
      <div className="camera-device-body">
        <p className="camera-intro">Phòng học được dùng chung cho mọi giảng viên. Tạo phòng và ghép camera một lần; khi lên lịch buổi học ở Lớp học, máy chủ tự khớp lượt quét theo phòng và khung giờ.</p>
        <form className="camera-device-form" onSubmit={event => { event.preventDefault(); void change({ action: "create", label }, "Đã thêm phòng học dùng chung."); }}>
          <label className="field"><span>Thêm phòng mới</span><input value={label} onChange={event => setLabel(event.target.value)}
            placeholder="Ví dụ D9-103" required maxLength={80} /></label>
          <button type="submit" className="btn primary" disabled={busy || rooms === null}><Plus />Thêm phòng</button>
        </form>
        {rooms && rooms.length > 4 && <label className="searchbox" style={{ width: "100%" }}>
          <Search size={16} />
          <input aria-label="Tìm phòng học" placeholder="Tìm tên phòng…" value={roomQuery} onChange={e => setRoomQuery(e.target.value)} />
        </label>}
        {rooms === null && !error && <p role="status" className="muted">Đang tải danh sách phòng…</p>}
        {rooms === null && error && <button className="btn" onClick={() => void refresh()}>Tải lại</button>}
        {rooms && rooms.length === 0 && <div className="empty" style={{ padding: "18px 10px" }}>
          <DoorOpen size={24} />
          <strong>Chưa có phòng học nào</strong>
          <span style={{ fontSize: ".8rem" }}>Nhập tên phòng ở trên để bắt đầu.</span>
        </div>}
        {rooms && rooms.length > 0 && <div className="room-list" role="listbox" aria-label="Danh sách phòng học">
          {filteredRooms.map(item => {
            const cache = roomCacheStatus(item);
            const active = room?.id === item.id;
            return <button type="button" key={item.id} role="option" aria-selected={active}
              className={"room-item" + (active ? " selected" : "")}
              onClick={() => { setSelected(item.id); setMessage(""); setError(""); }}>
              <div className="room-item-main">
                <strong>{item.label}</strong>
                <span>{item.schedule.length} buổi sắp tới{item.ownerUsername ? " · Tạo bởi " + item.ownerUsername : ""}</span>
              </div>
              <span className={"pill " + cache.tone}>{cache.label}</span>
            </button>;
          })}
          {filteredRooms.length === 0 && <p className="muted" style={{ fontSize: ".84rem", textAlign: "center", padding: "10px 0" }}>Không có phòng phù hợp.</p>}
        </div>}
      </div>
    </section>

    {room && <section className="panel">
      <div className="panel-head">
        <h2><Camera />Phòng {room.label}</h2>
        <div className="room-head-actions">
          {room.canDelete ? <>
            <button type="button" className="icon-btn" title="Đổi tên phòng" aria-label="Đổi tên phòng" disabled={busy}
              onClick={() => { setRenameText(room.label); setModalError(""); setDialog("rename"); }}>
              <Pencil size={16} />
            </button>
            <button type="button" className="icon-btn danger-icon" title="Xóa phòng học" aria-label="Xóa phòng học" disabled={busy}
              onClick={() => { setModalError(""); setDialog("delete"); }}>
              <Trash2 size={16} />
            </button>
          </> : <span className="pill owner-other" title="Chỉ người tạo phòng hoặc quản trị viên mới có thể sửa/xóa phòng này"><Lock size={12} /> Tạo bởi {room.ownerUsername || "giảng viên khác"}</span>}
        </div>
      </div>
      <div className="camera-device-body">
        <div className="camera-device-summary">
          <strong>Mã truy cập camera</strong>
          <span>{room.issuedAt === null ? "Chưa cấp mã" : "Đã cấp · " + date(room.issuedAt) + " " + time(room.issuedAt)}</span>
        </div>
        <div className="camera-device-actions">
          <button className="btn primary" disabled={busy} onClick={() => setDialog("pair")}><KeyRound />{room.issuedAt === null ? "Cấp mã truy cập" : "Thay mã truy cập"}</button>
          {room.issuedAt !== null && <button className="btn soft-danger" disabled={busy} onClick={() => { setModalError(""); setDialog("revoke"); }}>Thu hồi mã</button>}
        </div>
        {(() => {
          const cache = roomCacheStatus(room);
          return <div className="camera-telemetry">
            <div className="camera-telemetry-row"><strong>Trạng thái bộ nhớ đệm</strong><span className={"pill " + cache.tone}>{cache.label}</span></div>
            <div className="camera-telemetry-row"><strong>Đồng bộ gần nhất</strong><span>{room.lastSeenAt !== null ? date(room.lastSeenAt) + " " + time(room.lastSeenAt) : "Chưa kết nối"}</span></div>
            <div className="camera-telemetry-row"><strong>Xác nhận sạch lúc</strong><span>{room.lastCleanAt !== null ? date(room.lastCleanAt) + " " + time(room.lastCleanAt) : "Chưa có"}</span></div>
          </div>;
        })()}
        {(room.issues.length > 0 || (room.reviewCount ?? 0) > 0) && <div className="room-issues">
          <div className="room-issues-head">
            <span><AlertTriangle size={16} /> Nhật ký lượt lỗi &amp; bị từ chối ({room.issues.length || room.reviewCount})</span>
            <button type="button" className="btn compact" disabled={busy}
              onClick={() => void change({ action: "clear_issues", roomId: room.id }, "Đã xóa nhật ký lỗi và gửi lệnh dọn bộ nhớ đệm tới camera.")}>
              <Trash2 size={14} /> Xóa lỗi
            </button>
          </div>
          {(room.reviewCount ?? 0) > 0 && room.reviewClearedAt !== null && (room.lastSeenAt === null || room.lastSeenAt < room.reviewClearedAt) &&
            <p className="field-hint">Đã gửi lệnh xóa tới camera — bộ nhớ lỗi trên thiết bị sẽ tự xóa trong ≤60 giây khi camera đồng bộ.</p>}
          {room.issues.length === 0 && (room.reviewCount ?? 0) > 0 &&
            <p className="field-hint">Camera đang giữ {room.reviewCount} lượt lỗi cũ trong bộ nhớ flash. Bấm &ldquo;Xóa lỗi&rdquo; để dọn từ xa ở lần đồng bộ tiếp theo.</p>}
          {room.issues.length > 0 && <ul className="room-issues-list">
            {room.issues.map(item => {
              const stamp = item.scannedAtMs ?? item.receivedAtMs;
              return <li key={item.id} className="room-issue-item">
                <div className="room-issue-main">
                  <div className="room-issue-title">
                    <strong>{issueCodeLabel(item.code)}</strong>
                    <span className="pill sync-danger">HTTP {item.httpStatus}</span>
                  </div>
                  <div className="room-issue-meta">
                    {item.mssv ? "MSSV: " + item.mssv + " · " : ""}
                    {date(stamp)} {time(stamp, true)}
                  </div>
                </div>
              </li>;
            })}
          </ul>}
        </div>}
        <div className="room-schedule">
          <div className="room-schedule-head">
            <span><CalendarClock size={16} /> Lịch học sắp tới tại phòng {room.label}</span>
            <span className="muted">{schedule.length} buổi</span>
          </div>
          {schedule.length ? <ul className="room-schedule-list">
            {schedule.map(item => {
              const endAt = effectiveClose(item);
              return <li key={item.id} className="room-schedule-item">
                <div className="room-schedule-main">
                  <div className="room-schedule-title">
                    <strong>{item.courseCode}</strong>
                    {item.courseTitle && <span className="muted">{item.courseTitle}</span>}
                    <span className={"pill " + (item.owned ? "owner-mine" : "owner-other")}>{item.owned ? "Lớp của bạn" : "Giảng viên khác"}</span>
                  </div>
                  <div className="room-schedule-meta">
                    {date(item.starts)} · {time(item.starts)} – {endAt !== null ? time(endAt) : "Thủ công"} · Muộn từ {time(item.late)}
                  </div>
                </div>
                <LiveBadge session={item} now={now} />
              </li>;
            })}
          </ul> : <p className="field-hint">Chưa có buổi học nào sắp diễn ra tại phòng {room.label}. Hãy chọn phòng này khi lên lịch buổi học ở mục Lớp học.</p>}
        </div>
        <a className="text-btn" href="/camera-api-v1.md" download>Tài liệu tích hợp firmware camera</a>
      </div>
    </section>}

    {message && <p role="status" className="state-note">{message}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}

    {dialog === "pair" && room && <Pairing room={room} done={() => { void refresh(); onRoomsChange?.(); }} close={() => { setDialog(null); void refresh(); }} />}

    {dialog === "rename" && room && <Modal title="Đổi tên phòng học" subtitle={room.label} onClose={() => { if (!busy) setDialog(null); }}>
      <form onSubmit={e => { e.preventDefault(); void change({ action: "rename", roomId: room.id, label: renameText }, "Đã đổi tên phòng học.", true); }}>
        <div className="modal-body">
          <label className="field">Tên phòng mới
            <input required autoFocus maxLength={80} value={renameText} onChange={e => setRenameText(e.target.value)} />
          </label>
          {modalError && <p role="alert" className="form-error">{modalError}</p>}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" disabled={busy} onClick={() => setDialog(null)}>Hủy</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? "Đang lưu…" : "Lưu tên phòng"}</button>
        </div>
      </form>
    </Modal>}

    {dialog === "delete" && room && <Modal title="Xóa phòng học?" subtitle={room.label} onClose={() => { if (!busy) setDialog(null); }}>
      <div className="modal-body">
        <p>Phòng <strong>{room.label}</strong> và mã truy cập camera gắn với phòng này sẽ bị xóa vĩnh viễn.</p>
        {room.totalSessions > 0 && <p><strong>{room.totalSessions}</strong> buổi học từng gắn phòng này sẽ chuyển sang chế độ <em>Chỉ webcam</em> và vẫn giữ nguyên toàn bộ kết quả điểm danh.</p>}
        {modalError && <p role="alert" className="form-error">{modalError}</p>}
      </div>
      <div className="modal-footer">
        <button className="btn" disabled={busy} onClick={() => setDialog(null)}>Quay lại</button>
        <button className="btn danger" disabled={busy} onClick={() => void change({ action: "delete", roomId: room.id }, "Đã xóa phòng học " + room.label + ".", true)}><Trash2 />{busy ? "Đang xóa…" : "Xóa phòng"}</button>
      </div>
    </Modal>}

    {dialog === "revoke" && room && <Modal title="Thu hồi mã truy cập?" subtitle={room.label} onClose={() => { if (!busy) setDialog(null); }}>
      <div className="modal-body"><p>Camera đang ghép với phòng <strong>{room.label}</strong> sẽ ngừng gửi dữ liệu và cần quét mã mới để kết nối lại.</p>{modalError && <p role="alert" className="form-error">{modalError}</p>}</div>
      <div className="modal-footer">
        <button className="btn" disabled={busy} onClick={() => setDialog(null)}>Quay lại</button>
        <button className="btn danger" disabled={busy} onClick={() => void change({ action: "revoke", roomId: room.id, revision: room.revision }, "Đã thu hồi mã truy cập.", true)}>Thu hồi mã</button>
      </div>
    </Modal>}
  </div>;
}
