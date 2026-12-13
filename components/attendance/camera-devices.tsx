"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CalendarClock, Camera, DoorOpen, KeyRound, Plus, QrCode } from "lucide-react";
import type { CameraRoom } from "../../lib/camera-device";
import type { Snapshot } from "../../lib/attendance-types";
import { ApiError, api, qrImage } from "../../lib/browser-tools";
import { date, effectiveClose, time } from "../../lib/clock";
import { LiveBadge, Modal } from "./ui";

const adminPath = "/api/cameras";
const apiPath = "/api/v1/device";
const defaultKey = "lopqr";
const previewToken = "lqr_cam_" + "0".repeat(64);

function pairingJson(key: string, extra: string, baseUrl: string, roomId: string, token: string) {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(key) || key === "constructor" || key === "prototype") {
    throw new Error("Tên trường chứa cấu hình cần có 1–32 ký tự, bắt đầu bằng một chữ cái.");
  }
  let fields;
  try {
    fields = JSON.parse(extra);
  } catch {
    throw new Error("Các trường bổ sung cần là một đối tượng JSON hợp lệ.");
  }
  if (!fields || typeof fields !== "object" || Array.isArray(fields) ||
    ["__proto__", "constructor", "prototype", key].some(name => Object.hasOwn(fields, name))) {
    throw new Error("Các trường bổ sung cần là một đối tượng JSON và dùng tên khác trường chứa cấu hình.");
  }
  const value = JSON.stringify({
    ...fields,
    [key]: { v: 1, base_url: baseUrl, room_id: roomId, token },
  }).replace(/[^\x20-\x7E]/g, char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
  if (value.length > 500) throw new Error("Cấu hình QR vượt 500 byte. Hãy rút ngắn phần trường bổ sung.");
  return value;
}

function Pairing({ room, done, close }: { room: CameraRoom; done: () => void; close: () => void }) {
  const [key, setKey] = useState(defaultKey);
  const [extra, setExtra] = useState("{}");
  const [payload, setPayload] = useState("");
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function pair(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const baseUrl = location.origin + apiPath;
      pairingJson(key, extra, baseUrl, room.id, previewToken);
      // Load and check the QR generator before replacing any active credential.
      await qrImage(pairingJson(key, extra, baseUrl, room.id, previewToken));
      const { token } = await api<{ token: string }>(adminPath, { action: "issue", roomId: room.id, revision: room.revision });
      const json = pairingJson(key, extra, baseUrl, room.id, token);
      setPayload(json);
      done();
      setImage(await qrImage(json));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={room.issuedAt === null ? "Cấp mã truy cập camera" : "Thay mã truy cập camera"}
    subtitle={room.label} onClose={() => { if (!busy) close(); }}>
    <form onSubmit={pair}>
      <div className="modal-body camera-pair">
        {payload ? <>
          <p>Đưa mã QR này vào camera khi thiết bị đang ở chế độ cài đặt. Mã chứa thông tin đăng nhập và chỉ hiện trong cửa sổ này.</p>
          {image && <img className="camera-setup-qr" src={image} alt="Mã QR cài đặt camera" />}
          <label className="field"><span>JSON cài đặt</span><textarea className="camera-json" rows={4} readOnly value={payload}
            onFocus={event => event.target.select()} /></label>
        </> : <>
          <p>{room.issuedAt === null ? "Camera sẽ dùng mã này để xác thực cố định với phòng học đã chọn." :
            "Cấp mã mới sẽ vô hiệu hóa mã hiện tại. Quét mã mới để camera kết nối lại."}</p>
          <label className="field"><span>Trường chứa cấu hình</span><input required maxLength={32} value={key}
            onChange={event => setKey(event.target.value)} /></label>
          <label className="field"><span>Các trường JSON bổ sung</span><textarea className="camera-json" rows={3} maxLength={1000}
            value={extra} onChange={event => setExtra(event.target.value)} /></label>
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
  if (room.issuedAt === null) return { tone: "sync-warn", label: "Chưa cấp mã" };
  const pending = room.pendingCount ?? 0;
  const review = room.reviewCount ?? 0;
  if (pending > 0 && review > 0) return { tone: "sync-danger", label: "Còn " + pending + " chờ gửi · " + review + " lượt lỗi" };
  if (review > 0) return { tone: "sync-danger", label: "Có " + review + " lượt lỗi" };
  if (pending > 0) return { tone: "sync-warn", label: "Còn " + pending + " lượt chờ gửi" };
  if (room.lastSeenAt === null) return { tone: "phase-closed", label: "Chưa kết nối" };
  if (room.pendingCount === 0 && room.reviewCount === 0) return { tone: "sync-clean", label: "Sạch" };
  return { tone: "phase-closed", label: "Chưa báo cáo cache" };
}

export default function CameraDevices({ data, now, onExpired, onRoomsChange }: { data: Snapshot; now: number; onExpired: () => void; onRoomsChange?: () => void }) {
  const [rooms, setRooms] = useState<CameraRoom[] | null>(null);
  const [selected, setSelected] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"pair" | "revoke" | null>(null);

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

  const room = rooms?.find(item => item.id === selected) ?? rooms?.[0];
  const schedule = room?.schedule ?? [];

  async function change(body: object, success: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await api<{ roomId: string }>(adminPath, body);
      setSelected(result.roomId);
      if ("label" in body) setLabel("");
      setDialog(null);
      await refresh();
      onRoomsChange?.();
      setMessage(success);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onExpired();
      else {
        setError((err as Error).message);
        if (err instanceof ApiError && err.status === 409) await refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return <div className="camera-devices">
    <section className="panel">
      <div className="panel-head"><h2><DoorOpen />Phòng học dùng chung</h2></div>
      <div className="camera-device-body">
        <p className="camera-intro">Mỗi phòng học dùng chung cho mọi giảng viên. Ghép camera một lần theo phòng (VD: D9-103); khi lên lịch buổi học ở mục Lớp học, máy chủ sẽ tự khớp lượt quét theo phòng và khung giờ.</p>
        <form className="camera-device-form" onSubmit={event => { event.preventDefault(); void change({ action: "create", label }, "Đã thêm phòng học dùng chung."); }}>
          <label className="field"><span>Tên phòng mới</span><input value={label} onChange={event => setLabel(event.target.value)}
            placeholder="Ví dụ D9-103" required maxLength={80} /></label>
          <button type="submit" className="btn primary" disabled={busy || rooms === null}><Plus />Thêm phòng</button>
        </form>
        {room && <label className="field"><span>Phòng đang quản lý</span><select value={room.id}
          onChange={event => { setSelected(event.target.value); setMessage(""); setError(""); }}>
          {rooms?.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>}
        {rooms === null && !error && <p role="status">Đang tải danh sách phòng…</p>}
        {rooms === null && error && <button className="btn" onClick={() => void refresh()}>Tải lại</button>}
      </div>
    </section>
    {room && <section className="panel">
      <div className="panel-head"><h2><Camera />Camera phòng {room.label}</h2></div>
      <div className="camera-device-body">
        <div className="camera-device-summary"><strong>Mã truy cập</strong><span>{room.issuedAt === null ? "Chưa cấp" : "Đã cấp · " + date(room.issuedAt) + " " + time(room.issuedAt)}</span></div>
        <div className="camera-device-actions">
          <button className="btn primary" disabled={busy} onClick={() => setDialog("pair")}><KeyRound />{room.issuedAt === null ? "Cấp mã truy cập" : "Thay mã truy cập"}</button>
          {room.issuedAt !== null && <button className="btn danger" disabled={busy} onClick={() => { setError(""); setDialog("revoke"); }}>Thu hồi mã</button>}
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
        <a className="text-btn" href="/camera-api-v1.md" download>Hướng dẫn tích hợp firmware</a>
      </div>
    </section>}
    {message && <p role="status" className="state-note">{message}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {dialog === "pair" && room && <Pairing room={room} done={() => { void refresh(); onRoomsChange?.(); }} close={() => { setDialog(null); void refresh(); }} />}
    {dialog === "revoke" && room && <Modal title="Thu hồi mã truy cập?" subtitle={room.label} onClose={() => { if (!busy) setDialog(null); }}>
      <div className="modal-body"><p>Camera cần quét mã mới để tiếp tục gửi điểm danh.</p>{error && <p role="alert" className="form-error">{error}</p>}</div>
      <div className="modal-footer">
        <button className="btn" disabled={busy} onClick={() => setDialog(null)}>Quay lại</button>
        <button className="btn danger" disabled={busy} onClick={() => void change({ action: "revoke", roomId: room.id, revision: room.revision }, "Đã thu hồi mã truy cập.")}>Thu hồi mã</button>
      </div>
    </Modal>}
  </div>;
}
