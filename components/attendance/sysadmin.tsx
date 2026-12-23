"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, BookOpen, CalendarClock, Camera, KeyRound, LogOut, RefreshCw, Search, Shield, ShieldCheck, ShieldOff, Sparkles, Trash2, Users } from "lucide-react";
import type { AdminAccountRow, AdminCourseRow, AdminOverview, AdminRoomRow, AdminSessionRow } from "../../lib/admin-server";
import { ApiError, api } from "../../lib/browser-tools";
import { date, effectiveClose, isCameraOnline, phase, time } from "../../lib/clock";
import { folded } from "../../lib/roster";
import { CameraOnlineBadge, LiveBadge, Modal, RoleBadge, RoomSyncBadge } from "./ui";

const adminApi = "/api/admin";
type Tab = "accounts" | "courses" | "rooms" | "sessions";

type ConfirmState =
  | { kind: "purge_samples" }
  | { kind: "delete_account"; item: AdminAccountRow }
  | { kind: "delete_course"; item: AdminCourseRow }
  | { kind: "delete_room"; item: AdminRoomRow }
  | { kind: "revoke_room"; item: AdminRoomRow }
  | { kind: "delete_session"; item: AdminSessionRow }
  | { kind: "reset_password"; item: AdminAccountRow };

export default function SysadminPanel({
  currentUsername,
  now,
  onDataChanged,
  onExpired,
}: {
  currentUsername: string;
  now: number;
  onDataChanged: () => void;
  onExpired: () => void;
}) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [tab, setTab] = useState<Tab>("accounts");
  const [query, setQuery] = useState("");
  const [onlySample, setOnlySample] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [newPassword, setNewPassword] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api<AdminOverview>(adminApi);
      setOverview(data);
      setError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onExpired();
      else setError((err as Error).message);
    }
  }, [onExpired]);

  useEffect(() => {
    void load();
    const sync = () => { if (!document.hidden) void load(); };
    window.addEventListener("focus", sync);
    const poll = setInterval(sync, 5000);
    return () => {
      clearInterval(poll);
      window.removeEventListener("focus", sync);
    };
  }, [load]);

  async function runAction(body: Record<string, unknown>, okMsg: string, fromModal = false) {
    setBusy(true);
    if (fromModal) setModalError("");
    else setError("");
    setMessage("");
    try {
      await api(adminApi, body);
      setConfirm(null);
      setNewPassword("");
      await load();
      onDataChanged();
      setMessage(okMsg);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onExpired();
      else {
        const msg = (err as Error).message;
        if (fromModal) setModalError(msg);
        else setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  if (!overview && !error) {
    return <div className="loading-pane"><div className="skeleton-card" /><span>Đang tải bảng quản trị hệ thống…</span></div>;
  }

  const q = folded(query);
  const accounts = (overview?.accounts ?? []).filter(a => folded(a.username + " " + a.role).includes(q));
  const courses = (overview?.courses ?? []).filter(c => (!onlySample || c.sample) && folded([c.code, c.title, c.ownerUsername || ""].join(" ")).includes(q));
  const rooms = (overview?.rooms ?? []).filter(r => folded([r.label, r.ownerUsername || ""].join(" ")).includes(q));
  const sessions = (overview?.sessions ?? []).filter(s => folded([s.courseCode, s.ownerUsername || "", s.roomLabel || ""].join(" ")).includes(q));

  const stats = overview?.stats;
  const onlineRooms = (overview?.rooms ?? []).filter(r => now > 0 ? isCameraOnline(r, now) : r.online).length;
  const kpis = stats ? [
    { name: "Tài khoản", value: stats.accounts, sub: stats.admins + " quản trị viên", icon: Users, theme: "violet" },
    { name: "Lớp học", value: stats.courses, sub: stats.sampleCourses > 0 ? stats.sampleCourses + " lớp mẫu" : "Không còn lớp mẫu", icon: BookOpen, theme: stats.sampleCourses > 0 ? "amber" : "green" },
    { name: "Buổi học", value: stats.sessions, sub: stats.activeSessions + " đang hoạt động", icon: CalendarClock, theme: "green" },
    { name: "Phòng camera", value: stats.rooms, sub: onlineRooms + " online · " + stats.pairedRooms + " đã ghép", icon: Camera, theme: "slate" },
  ] : [];

  return <div className="admin-shell">
    {stats && <div className="admin-stats">
      {kpis.map(k => <div className={"stat " + k.theme} key={k.name}>
        <div><span>{k.name}</span><strong>{String(k.value).padStart(2, "0")}</strong><small className="muted" style={{ fontSize: ".74rem" }}>{k.sub}</small></div>
        <span className="stat-icon"><k.icon size={21} strokeWidth={1.8} /></span>
      </div>)}
    </div>}

    <section className="panel admin-maintenance">
      <div className="admin-maint-info">
        <strong>Dọn dẹp dữ liệu hệ thống</strong>
        <span>Xóa toàn bộ lớp mẫu cũ còn sót hoặc thu hồi các phiên đăng nhập và giới hạn đăng nhập đã hết hạn.</span>
      </div>
      <div className="admin-maint-actions">
        <button type="button" className="btn compact soft-danger" disabled={busy || !stats?.sampleCourses}
          onClick={() => { setModalError(""); setConfirm({ kind: "purge_samples" }); }}>
          <Sparkles size={14} /> Dọn lớp mẫu ({stats?.sampleCourses ?? 0})
        </button>
        <button type="button" className="btn compact" disabled={busy}
          onClick={() => void runAction({ action: "purge_expired_limits" }, "Đã dọn các phiên đăng nhập và giới hạn đã hết hạn.")}>
          <Trash2 size={14} /> Dọn phiên hết hạn ({stats?.activeLoginSessions ?? 0} đang mở)
        </button>
        <button type="button" className="btn compact" disabled={busy} onClick={() => void load()}>
          <RefreshCw size={14} /> Làm mới
        </button>
      </div>
    </section>

    {message && <p role="status" className="state-note" style={{ margin: 0 }}>{message}</p>}
    {error && <p role="alert" className="load-error" style={{ margin: 0 }}>{error}</p>}

    <section className="panel table-panel">
      <div className="admin-tabs" role="tablist" aria-label="Danh mục quản trị">
        <button type="button" role="tab" aria-selected={tab === "accounts"} className={"admin-tab" + (tab === "accounts" ? " active" : "")} onClick={() => { setTab("accounts"); setQuery(""); }}>
          <Users size={15} /> Tài khoản <span className="admin-tab-count">{overview?.accounts.length ?? 0}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "courses"} className={"admin-tab" + (tab === "courses" ? " active" : "")} onClick={() => { setTab("courses"); setQuery(""); }}>
          <BookOpen size={15} /> Lớp học <span className="admin-tab-count">{overview?.courses.length ?? 0}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "rooms"} className={"admin-tab" + (tab === "rooms" ? " active" : "")} onClick={() => { setTab("rooms"); setQuery(""); }}>
          <Camera size={15} /> Phòng camera <span className="admin-tab-count">{overview?.rooms.length ?? 0}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "sessions"} className={"admin-tab" + (tab === "sessions" ? " active" : "")} onClick={() => { setTab("sessions"); setQuery(""); }}>
          <CalendarClock size={15} /> Buổi học <span className="admin-tab-count">{overview?.sessions.length ?? 0}</span>
        </button>
      </div>

      <div className="table-toolbar" style={{ paddingTop: 14 }}>
        <label className="searchbox">
          <Search size={16} />
          <input aria-label="Tìm trong quản trị" placeholder="Tìm nhanh…" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        {tab === "courses" && <label className="inline-check" style={{ marginTop: 0 }}>
          <input type="checkbox" checked={onlySample} onChange={e => setOnlySample(e.target.checked)} />
          Chỉ hiện lớp mẫu
        </label>}
      </div>

      {tab === "accounts" && <div className="table-scroll">
        <table>
          <thead><tr><th>Tên đăng nhập</th><th>Vai trò</th><th>Lớp</th><th>Buổi</th><th>Phòng</th><th>Phiên mở</th><th>Thao tác</th></tr></thead>
          <tbody>
            {accounts.map(a => {
              const isSelf = a.username.toLowerCase() === currentUsername.toLowerCase();
              return <tr key={a.username}>
                <td><strong>{a.username}</strong> {isSelf && <span className="pill owner-mine">Bạn</span>} {a.isEnvAdmin && <span className="pill sync-clean" title="Chỉ định qua ADMIN_USERNAMES">ENV</span>}</td>
                <td><RoleBadge role={a.role} /></td>
                <td className="number-cell">{a.courseCount}</td>
                <td className="number-cell">{a.sessionCount}</td>
                <td className="number-cell">{a.roomCount}</td>
                <td className="number-cell">{a.activeLogins}</td>
                <td>
                  <div className="row-actions">
                    {!isSelf && !a.isEnvAdmin && <button type="button" className="btn compact" disabled={busy}
                      title={a.role === "admin" ? "Hạ xuống Giảng viên" : "Cấp quyền Quản trị viên"}
                      onClick={() => void runAction({ action: "set_role", username: a.username, role: a.role === "admin" ? "instructor" : "admin" },
                        a.role === "admin" ? "Đã chuyển " + a.username + " về Giảng viên." : "Đã cấp quyền Quản trị viên cho " + a.username + ".")}>
                      {a.role === "admin" ? <><ShieldOff size={14} /> Hạ quyền</> : <><ShieldCheck size={14} /> Cấp Admin</>}
                    </button>}
                    <button type="button" className="icon-btn" title="Đặt lại mật khẩu" aria-label="Đặt lại mật khẩu" disabled={busy}
                      onClick={() => { setNewPassword(""); setModalError(""); setConfirm({ kind: "reset_password", item: a }); }}>
                      <KeyRound size={15} />
                    </button>
                    <button type="button" className="icon-btn" title="Đăng xuất tất cả thiết bị" aria-label="Đăng xuất tất cả thiết bị" disabled={busy || a.activeLogins === 0}
                      onClick={() => void runAction({ action: "revoke_user_sessions", username: a.username }, "Đã đăng xuất mọi phiên của " + a.username + ".")}>
                      <LogOut size={15} />
                    </button>
                    {!isSelf && !a.isEnvAdmin && <button type="button" className="icon-btn danger-icon" title="Xóa tài khoản" aria-label="Xóa tài khoản" disabled={busy}
                      onClick={() => { setModalError(""); setConfirm({ kind: "delete_account", item: a }); }}>
                      <Trash2 size={15} />
                    </button>}
                  </div>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>}

      {tab === "courses" && <div className="table-scroll">
        <table>
          <thead><tr><th>Mã lớp</th><th>Tên lớp</th><th>Giảng viên</th><th>Sĩ số</th><th>Số buổi</th><th>Loại</th><th></th></tr></thead>
          <tbody>
            {courses.map(c => <tr key={c.id}>
              <td><strong>{c.code}</strong></td>
              <td>{c.title || <span className="muted">—</span>}</td>
              <td>{c.ownerUsername || <span className="muted">(cũ)</span>}</td>
              <td className="number-cell">{c.studentCount}</td>
              <td className="number-cell">{c.sessionCount}</td>
              <td>{c.sample ? <span className="pill sync-warn">Lớp mẫu</span> : <span className="pill phase-open">Chính thức</span>}</td>
              <td><div className="row-actions">
                <button type="button" className="icon-btn danger-icon" title="Xóa lớp học" aria-label="Xóa lớp học" disabled={busy}
                  onClick={() => { setModalError(""); setConfirm({ kind: "delete_course", item: c }); }}>
                  <Trash2 size={15} />
                </button>
              </div></td>
            </tr>)}
          </tbody>
        </table>
      </div>}

      {tab === "rooms" && <div className="table-scroll">
        <table>
          <thead><tr><th>Phòng học</th><th>Người tạo</th><th>Trạng thái</th><th>Kết nối cuối</th><th>Buổi gắn phòng</th><th></th></tr></thead>
          <tbody>
            {rooms.map(r => <tr key={r.id}>
              <td><strong>{r.label}</strong></td>
              <td>{r.ownerUsername || <span className="muted">—</span>}</td>
              <td><div className="status-badges"><CameraOnlineBadge room={r} now={now} roomLabel={r.label} />{r.issuedAt !== null && <RoomSyncBadge room={r} />}</div></td>
              <td className="number-cell">{r.lastSeenAt ? date(r.lastSeenAt) + " " + time(r.lastSeenAt) : "—"}</td>
              <td className="number-cell">{r.totalSessions} ({r.activeSessions} mở)</td>
              <td><div className="row-actions">
                {r.issuedAt !== null && <button type="button" className="btn compact" disabled={busy}
                  onClick={() => { setModalError(""); setConfirm({ kind: "revoke_room", item: r }); }}>Thu hồi mã</button>}
                <button type="button" className="icon-btn danger-icon" title="Xóa phòng" aria-label="Xóa phòng" disabled={busy}
                  onClick={() => { setModalError(""); setConfirm({ kind: "delete_room", item: r }); }}>
                  <Trash2 size={15} />
                </button>
              </div></td>
            </tr>)}
          </tbody>
        </table>
      </div>}

      {tab === "sessions" && <div className="table-scroll">
        <table>
          <thead><tr><th>Lớp</th><th>Giảng viên</th><th>Phòng</th><th>Ngày &amp; Giờ</th><th>Đã quét</th><th>Trạng thái</th><th></th></tr></thead>
          <tbody>
            {sessions.map(s => {
              const endAt = effectiveClose(s);
              return <tr key={s.id}>
                <td><strong>{s.courseCode}</strong></td>
                <td>{s.ownerUsername || <span className="muted">—</span>}</td>
                <td>{s.roomLabel ? <span className="room-tag">{s.roomLabel}</span> : <span className="muted">Webcam</span>}</td>
                <td className="number-cell">{date(s.starts)} · {time(s.starts)}–{endAt ? time(endAt) : "Thủ công"}</td>
                <td className="number-cell">{s.present} / {s.size}</td>
                <td><LiveBadge session={{ ...s, closed: phase(s, now) === "closed" ? (s.closed ?? endAt) : s.closed }} now={now} /></td>
                <td><div className="row-actions">
                  <button type="button" className="icon-btn danger-icon" title="Xóa buổi học" aria-label="Xóa buổi học" disabled={busy}
                    onClick={() => { setModalError(""); setConfirm({ kind: "delete_session", item: s }); }}>
                    <Trash2 size={15} />
                  </button>
                </div></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>}

      {((tab === "accounts" && !accounts.length) || (tab === "courses" && !courses.length) || (tab === "rooms" && !rooms.length) || (tab === "sessions" && !sessions.length)) &&
        <div className="empty"><Shield size={24} /><strong>Không có dữ liệu phù hợp</strong></div>}
      <div className="table-footer">
        <span>Tổng điểm danh đã ghi nhận toàn hệ thống: <strong>{stats?.totalScans ?? 0}</strong></span>
      </div>
    </section>

    {confirm?.kind === "purge_samples" && <Modal title="Dọn toàn bộ lớp mẫu?" onClose={() => { if (!busy) setConfirm(null); }}>
      <div className="modal-body">
        <p>Thao tác này sẽ xóa vĩnh viễn <strong>{stats?.sampleCourses ?? 0}</strong> lớp mẫu cũ cùng toàn bộ sinh viên và buổi điểm danh của các lớp mẫu đó. Các lớp học thật không bị ảnh hưởng.</p>
        {modalError && <p className="form-error">{modalError}</p>}
      </div>
      <div className="modal-footer">
        <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>Hủy</button>
        <button className="btn danger" disabled={busy} onClick={() => void runAction({ action: "purge_samples" }, "Đã dọn sạch toàn bộ lớp mẫu.", true)}>
          <Trash2 />{busy ? "Đang xóa…" : "Xóa toàn bộ lớp mẫu"}
        </button>
      </div>
    </Modal>}

    {confirm?.kind === "reset_password" && <Modal title="Đặt lại mật khẩu" subtitle={confirm.item.username} onClose={() => { if (!busy) setConfirm(null); }}>
      <form onSubmit={e => { e.preventDefault(); void runAction({ action: "reset_password", username: confirm.item.username, password: newPassword }, "Đã đặt lại mật khẩu và đăng xuất các phiên cũ của " + confirm.item.username + ".", true); }}>
        <div className="modal-body">
          <p>Mọi phiên đăng nhập hiện tại của tài khoản <strong>{confirm.item.username}</strong> sẽ bị đăng xuất sau khi đổi mật khẩu.</p>
          <label className="field" style={{ marginTop: 12 }}>Mật khẩu mới (12–128 ký tự)
            <input type="password" required minLength={12} maxLength={128} autoFocus value={newPassword} onChange={e => setNewPassword(e.target.value)} />
          </label>
          {modalError && <p className="form-error">{modalError}</p>}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" disabled={busy} onClick={() => setConfirm(null)}>Hủy</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? "Đang lưu…" : "Đặt lại mật khẩu"}</button>
        </div>
      </form>
    </Modal>}

    {confirm?.kind === "delete_account" && <Modal title="Xóa tài khoản?" subtitle={confirm.item.username} onClose={() => { if (!busy) setConfirm(null); }}>
      <div className="modal-body">
        <p>Tài khoản <strong>{confirm.item.username}</strong> cùng <strong>{confirm.item.courseCount}</strong> lớp học và <strong>{confirm.item.sessionCount}</strong> buổi điểm danh sẽ bị xóa vĩnh viễn. Các phòng camera do tài khoản này tạo sẽ được chuyển quyền sở hữu sang bạn.</p>
        {modalError && <p className="form-error">{modalError}</p>}
      </div>
      <div className="modal-footer">
        <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>Hủy</button>
        <button className="btn danger" disabled={busy} onClick={() => void runAction({ action: "delete_account", username: confirm.item.username }, "Đã xóa tài khoản " + confirm.item.username + ".", true)}>
          <Trash2 />{busy ? "Đang xóa…" : "Xóa tài khoản"}
        </button>
      </div>
    </Modal>}

    {confirm?.kind === "delete_course" && <Modal title="Xóa lớp học?" subtitle={confirm.item.code} onClose={() => { if (!busy) setConfirm(null); }}>
      <div className="modal-body">
        <p>Lớp <strong>{confirm.item.code}</strong> ({confirm.item.studentCount} sinh viên, {confirm.item.sessionCount} buổi) sẽ bị xóa vĩnh viễn.</p>
        {modalError && <p className="form-error">{modalError}</p>}
      </div>
      <div className="modal-footer">
        <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>Hủy</button>
        <button className="btn danger" disabled={busy} onClick={() => void runAction({ action: "delete_course", courseId: confirm.item.id }, "Đã xóa lớp " + confirm.item.code + ".", true)}>
          <Trash2 />{busy ? "Đang xóa…" : "Xóa lớp"}
        </button>
      </div>
    </Modal>}

    {confirm?.kind === "delete_room" && <Modal title="Xóa phòng học?" subtitle={confirm.item.label} onClose={() => { if (!busy) setConfirm(null); }}>
      <div className="modal-body">
        <p>Phòng <strong>{confirm.item.label}</strong> và mã truy cập camera sẽ bị xóa. {confirm.item.totalSessions} buổi học liên quan sẽ chuyển về chế độ webcam nhưng vẫn giữ dữ liệu điểm danh.</p>
        {modalError && <p className="form-error">{modalError}</p>}
      </div>
      <div className="modal-footer">
        <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>Hủy</button>
        <button className="btn danger" disabled={busy} onClick={() => void runAction({ action: "delete_room", roomId: confirm.item.id }, "Đã xóa phòng " + confirm.item.label + ".", true)}>
          <Trash2 />{busy ? "Đang xóa…" : "Xóa phòng"}
        </button>
      </div>
    </Modal>}

    {confirm?.kind === "revoke_room" && <Modal title="Thu hồi mã camera?" subtitle={confirm.item.label} onClose={() => { if (!busy) setConfirm(null); }}>
      <div className="modal-body">
        <p>Camera tại phòng <strong>{confirm.item.label}</strong> sẽ bị ngắt quyền truy cập và cần quét lại mã QR mới.</p>
        {modalError && <p className="form-error">{modalError}</p>}
      </div>
      <div className="modal-footer">
        <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>Hủy</button>
        <button className="btn danger" disabled={busy} onClick={() => void runAction({ action: "revoke_room_token", roomId: confirm.item.id }, "Đã thu hồi mã camera phòng " + confirm.item.label + ".", true)}>
          Thu hồi mã
        </button>
      </div>
    </Modal>}

    {confirm?.kind === "delete_session" && <Modal title="Xóa buổi học?" subtitle={confirm.item.courseCode + " · " + date(confirm.item.starts)} onClose={() => { if (!busy) setConfirm(null); }}>
      <div className="modal-body">
        <p>Buổi học này và toàn bộ lượt điểm danh ({confirm.item.present}/{confirm.item.size}) sẽ bị xóa vĩnh viễn.</p>
        {modalError && <p className="form-error">{modalError}</p>}
      </div>
      <div className="modal-footer">
        <button className="btn" disabled={busy} onClick={() => setConfirm(null)}>Hủy</button>
        <button className="btn danger" disabled={busy} onClick={() => void runAction({ action: "delete_session", sessionId: confirm.item.id }, "Đã xóa buổi học.", true)}>
          <Trash2 />{busy ? "Đang xóa…" : "Xóa buổi học"}
        </button>
      </div>
    </Modal>}
  </div>;
}
