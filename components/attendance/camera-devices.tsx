"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CalendarClock, Camera, Check, ChevronDown, Copy, DoorOpen, KeyRound, Lock, Pencil, Plus, QrCode, Search, Trash2, Wifi } from "lucide-react";
import type { CameraRoom } from "../../lib/camera-device";
import type { Snapshot } from "../../lib/attendance-types";
import { ApiError, api, qrImage } from "../../lib/browser-tools";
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
  vflip: boolean;
  hmirror: boolean;
};

function pairingJson(key: string, extra: string, baseUrl: string, roomId: string, token: string, esp?: EspOptions) {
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
  if (esp) {
    const ssid = esp.ssid.trim();
    if (ssid) {
      merged.SSID = ssid;
      if (esp.wifipass) merged.wifipass = esp.wifipass;
    }
    if (esp.flash.trim() !== "") {
      const f = Number(esp.flash);
      if (!Number.isInteger(f) || f < 0 || f > 255) {
        throw new Error("Độ sáng đèn Flash cần là số nguyên từ 0 đến 255.");
      }
      merged.flash = f;
    }
    if (esp.vflip) merged.vflip = 1;
    if (esp.hmirror) merged.hmirror = 1;
  }
  const value = JSON.stringify({
    ...merged,
    [key]: { v: 1, base_url: baseUrl, room_id: roomId, token },
  }).replace(/[^\x20-\x7E]/g, char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
  if (value.length > 500) throw new Error("Cấu hình QR vượt 500 byte. Hãy rút ngắn tên Wi-Fi hoặc phần trường bổ sung.");
  return value;
}

function Pairing({ room, done, close }: { room: CameraRoom; done: () => void; close: () => void }) {
  const [key, setKey] = useState(defaultKey);
  const [extra, setExtra] = useState("{}");
  const [esp, setEsp] = useState<EspOptions>({ ssid: "", wifipass: "", flash: "", vflip: false, hmirror: false });
  const [payload, setPayload] = useState("");
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function pair(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const baseUrl = location.origin + apiPath;
      const preview = pairingJson(key, extra, baseUrl, room.id, previewToken, esp);
      // Load and check the QR generator before replacing any active credential.
      await qrImage(preview);
      const { token } = await api<{ token: string }>(adminPath, { action: "issue", roomId: room.id, revision: room.revision });
      const json = pairingJson(key, extra, baseUrl, room.id, token, esp);
      setPayload(json);
      done();
      setImage(await qrImage(json));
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
          <p>Đưa mã QR này trước ống kính camera khi thiết bị đang ở chế độ cài đặt (Setup Mode). Mã chứa khóa xác thực phòng và chỉ hiển thị một lần tại đây.</p>
          {image && <img className="camera-setup-qr" src={image} alt="Mã QR cài đặt camera" />}
          <div className="field">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>JSON cài đặt</span>
              <button type="button" className="text-btn" onClick={() => void copyPayload()}>
                {copied ? <><Check size={14} /> Đã sao chép</> : <><Copy size={14} /> Sao chép JSON</>}
              </button>
            </div>
            <textarea className="camera-json" rows={4} readOnly value={payload} onFocus={event => event.target.select()} />
          </div>
        </> : <>
          <p>{room.issuedAt === null ? "Tạo mã QR ghép nối một lần để camera phòng học tự động đồng bộ lịch và gửi điểm danh về đúng phòng." :
            "Cấp mã mới sẽ vô hiệu hóa mã hiện tại ngay lập tức. Hãy đưa mã mới vào camera để kết nối lại."}</p>
          <details className="collapsible-box">
            <summary>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}><Wifi size={15} /> Cài đặt Wi-Fi &amp; camera ESP32 (tùy chọn)</span>
              <ChevronDown size={15} />
            </summary>
            <div className="collapsible-inner">
              <div className="field-grid">
                <label className="field">Tên Wi-Fi (SSID)
                  <input maxLength={64} placeholder="Để trống nếu giữ nguyên" value={esp.ssid} onChange={e => setEsp({ ...esp, ssid: e.target.value })} />
                </label>
                <label className="field">Mật khẩu Wi-Fi
                  <input type="password" maxLength={64} placeholder="Tùy chọn" value={esp.wifipass} onChange={e => setEsp({ ...esp, wifipass: e.target.value })} />
                </label>
              </div>
              <div className="field-grid">
                <label className="field">Đèn Flash (0–255)
                  <input type="number" min={0} max={255} placeholder="VD: 128" value={esp.flash} onChange={e => setEsp({ ...esp, flash: e.target.value })} />
                </label>
                <div className="field">Hướng ảnh camera
                  <label className="inline-check"><input type="checkbox" checked={esp.vflip} onChange={e => setEsp({ ...esp, vflip: e.target.checked })} /> Lật dọc (vflip)</label>
                  <label className="inline-check"><input type="checkbox" checked={esp.hmirror} onChange={e => setEsp({ ...esp, hmirror: e.target.checked })} /> Lật ngang (hmirror)</label>
                </div>
              </div>
            </div>
          </details>
          <details className="collapsible-box">
            <summary>
              <span>Tùy chọn JSON nâng cao</span>
              <ChevronDown size={15} />
            </summary>
            <div className="collapsible-inner">
              <label className="field"><span>Trường chứa cấu hình</span><input required maxLength={32} value={key}
                onChange={event => setKey(event.target.value)} /></label>
              <label className="field"><span>Các trường JSON bổ sung</span><textarea className="camera-json" rows={3} maxLength={1000}
                value={extra} onChange={event => setExtra(event.target.value)} /></label>
            </div>
          </details>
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
