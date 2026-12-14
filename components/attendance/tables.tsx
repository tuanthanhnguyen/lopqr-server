"use client";
import { useEffect,useMemo,useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Check, Download, FileClock, FileSpreadsheet, FolderOpen, ListFilter, ListChecks, Pencil, Plus, QrCode, Search, Trash2, Upload, UsersRound } from "lucide-react";
import { AttBadge,Avatar,CameraOnlineBadge,LiveBadge,SyncBadge } from "./ui";
import { folded } from "../../lib/roster";
import { computeCameraSync,date,effectiveClose,phase,time,preciseTime } from "../../lib/clock";
import type { Course,Member,Session,Snapshot,Student } from "../../lib/attendance-types";
import { exportSession } from "../../lib/browser-tools";

export function AttendanceTable({members,session,course,now,onImport}:{members:Member[];session?:Session;course:Course;now:number;onImport:()=>void}) {
  const [query,setQuery]=useState(""),[filter,setFilter]=useState("all"),[page,setPage]=useState(0);
  useEffect(()=>{setPage(0);setQuery("");setFilter("all");},[session?.id,course.id]);
  const closed=!!session&&phase(session,now)==="closed";
  const filtered=useMemo(()=>{const q=folded(query);
    return members.filter(m=>(filter==="all" || (m.status||"pending")===filter) && folded([m.name,m.mssv,m.group].join(" ")).includes(q));},[members,query,filter]);
  const lastPage=Math.max(0,Math.ceil(filtered.length/8)-1),current=Math.min(page,lastPage);
  return <section className="panel table-panel"><div className="panel-head table-head"><div className="section-title"><span className="tiny-icon"><ListChecks/></span><h2>Danh sách điểm danh</h2></div><button className="btn compact" disabled={!session} onClick={()=>session&&exportSession(course.code,session.starts,closed,members)}><Download/>Xuất CSV</button></div>
    <div className="table-toolbar"><label className="searchbox"><Search size={17}/><input aria-label="Tìm kiếm sinh viên" placeholder="Tìm theo tên, MSSV hoặc lớp…" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label><label className="filter-select"><ListFilter size={16}/><select aria-label="Lọc trạng thái" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}><option value="all">Tất cả trạng thái</option><option value="ontime">Đúng giờ</option><option value="late">Đi muộn</option><option value="pending">{closed?"Vắng":"Chưa quét"}</option></select></label></div>
    <div className="table-scroll"><table><thead><tr><th>Sinh viên</th><th>MSSV</th><th>Lớp SV</th><th>Trạng thái</th><th>Giờ quét</th><th>Giờ nhận</th></tr></thead><tbody>{filtered.slice(current*8,current*8+8).map(m=><tr key={m.mssv}><td><div className="student-cell"><Avatar name={m.name} code={m.mssv}/><span>{m.name}</span></div></td><td className="number-cell">{m.mssv}</td><td>{m.group}</td><td><AttBadge member={m} closed={closed}/></td><td className={"number-cell "+(m.scanned==null?"dash":"")} title={m.scanned==null?"":date(m.scanned)+" "+preciseTime(m.scanned)}>{time(m.scanned,true)}</td><td className={"number-cell "+(m.received==null?"dash":"")} title={m.received==null?"":date(m.received)+" "+preciseTime(m.received)}>{time(m.received,true)}</td></tr>)}</tbody></table></div>
    {!filtered.length&&<div className="empty"><UsersRound size={25}/><strong>{members.length?"Không tìm thấy sinh viên phù hợp":!session?"Chưa có buổi điểm danh":"Danh sách lớp đang trống"}</strong>{!members.length&&!closed&&<button className="text-btn" onClick={onImport}>Nhập danh sách sinh viên</button>}</div>}
    <div className="table-footer"><span>{filtered.length?((current*8+1)+"–"+Math.min(current*8+8,filtered.length)+" trong "+filtered.length+" sinh viên"):"0 sinh viên"}</span><div><button className="icon-btn" disabled={current===0} aria-label="Trang trước" onClick={()=>setPage(current-1)}><ChevronLeft size={17}/></button><span className="page-index">{current+1}</span><button className="icon-btn" disabled={current>=lastPage} aria-label="Trang sau" onClick={()=>setPage(current+1)}><ChevronRight size={17}/></button></div></div></section>;
}

export function ClassesView({data,course,onSelect,onImport,onLive,onOpen,onEditCourse,onDeleteCourse,onDeleteStudent,onShowQr,now}:{
  data:Snapshot;
  course:Course;
  onSelect:(id:string)=>void;
  onImport:()=>void;
  onLive:(id:string)=>void;
  onOpen:()=>void;
  onEditCourse:(c:Course)=>void;
  onDeleteCourse:(c:Course)=>void;
  onDeleteStudent:(s:Student)=>void;
  onShowQr:(s:Student)=>void;
  now:number;
}) {
  const [q,setQ]=useState("");useEffect(()=>setQ(""),[course.id]);
  const visible=data.students.filter(s=>folded(s.mssv+" "+s.name+" "+s.group).includes(folded(q)));
  const courseHasActive=data.sessions.some(s=>s.courseId===course.id&&phase(s,now)!=="closed");
  return <><div className="course-tiles">{data.courses.map(c=>{
    const upcoming=data.sessions.filter(s=>s.courseId===c.id&&phase(s,now)!=="closed");
    const active=upcoming.find(s=>phase(s,now)==="open")||upcoming[0];
    return <button className={"course-tile "+(c.id===course.id?"selected":"")} key={c.id} onClick={()=>onSelect(c.id)}><div className="tile-icon"><FolderOpen size={21}/></div><div className="tile-info"><strong>{c.code}{!!c.sample&&<span className="pill sync-warn">Lớp mẫu</span>}</strong><span>{c.title||"Lớp học"}</span></div>{c.id===course.id&&<Check size={16} className="tile-check"/>}<div className="tile-foot"><span><UsersRound size={14}/>{c.size} SV{upcoming.length>0?" · "+upcoming.length+" buổi":""}</span>{active&&<LiveBadge session={active} now={now}/>}</div></button>;
  })}</div>
  <section className="panel table-panel"><div className="panel-head table-head"><div className="section-title"><span className="tiny-icon"><FileSpreadsheet/></span><h2>Danh sách lớp {course.code}</h2>{!!course.sample&&<span className="pill sync-warn">Lớp mẫu</span>}</div>
    <div className="toolbar-actions">
      <button className="btn compact" onClick={()=>onEditCourse(course)}><Pencil size={14}/>Sửa lớp</button>
      <button className="btn compact soft-danger" onClick={()=>onDeleteCourse(course)}><Trash2 size={14}/>Xóa lớp</button>
      <button className="btn compact" onClick={onImport}><Upload/>Nhập danh sách</button>
    </div>
  </div><div className="table-toolbar"><label className="searchbox"><Search size={17}/><input aria-label="Tìm trong danh sách lớp" value={q} onChange={e=>setQ(e.target.value)} placeholder="Tìm tên, MSSV hoặc lớp…"/></label><div className="toolbar-actions">{courseHasActive&&<button className="text-btn" onClick={()=>onLive(course.id)}><ListChecks size={16}/>Mở điểm danh</button>}<button className="btn compact light-purple" onClick={onOpen}><Plus size={15}/>Lên lịch buổi học</button></div></div>
  <div className="table-scroll"><table className="roster-table"><thead><tr><th>Họ và tên</th><th>Mã số sinh viên</th><th>Lớp sinh viên</th><th></th></tr></thead><tbody>{visible.map(s=><tr key={s.mssv}><td><div className="student-cell"><Avatar name={s.name} code={s.mssv}/>{s.name}</div></td><td className="number-cell">{s.mssv}</td><td>{s.group}</td><td><div className="row-actions"><button className="icon-btn" title="Xem mã QR sinh viên" aria-label="Xem mã QR sinh viên" onClick={()=>onShowQr(s)}><QrCode size={15}/></button><button className="icon-btn danger-icon" title="Xóa sinh viên khỏi lớp" aria-label="Xóa sinh viên khỏi lớp" onClick={()=>onDeleteStudent(s)}><Trash2 size={15}/></button></div></td></tr>)}</tbody></table></div>{!visible.length&&<div className="empty"><UsersRound/><strong>{q?"Không có sinh viên phù hợp":"Lớp chưa có sinh viên"}</strong>{!q&&<button className="text-btn" onClick={onImport}>Nhập danh sách sinh viên</button>}</div>}<div className="table-footer">{visible.length} sinh viên</div></section></>;
}

export function HistoryView({data,now,onSelect,onEdit,onDelete}:{data:Snapshot;now:number;onSelect:(s:Session)=>void;onEdit:(s:Session)=>void;onDelete:(s:Session)=>void}) {
  const [filter,setFilter]=useState("all");
  const [phaseFilter,setPhaseFilter]=useState<"all"|"upcoming"|"closed">("all");
  const sessions=data.sessions.filter(s=>{
    if(filter!=="all"&&s.courseId!==filter)return false;
    const p=phase(s,now);
    if(phaseFilter==="upcoming")return p!=="closed";
    if(phaseFilter==="closed")return p==="closed";
    return true;
  });
  const roomsById=new Map(data.rooms.map(r=>[r.id,r]));
  return <section className="panel table-panel"><div className="panel-head table-head"><div className="section-title"><span className="tiny-icon"><FileClock/></span><h2>Lịch &amp; lịch sử buổi học</h2></div>
    <div className="toolbar-actions">
      <div className="filter-tabs" role="tablist" aria-label="Lọc trạng thái buổi học">
        <button type="button" className={phaseFilter==="all"?"active":""} onClick={()=>setPhaseFilter("all")}>Tất cả</button>
        <button type="button" className={phaseFilter==="upcoming"?"active":""} onClick={()=>setPhaseFilter("upcoming")}>Đang mở &amp; Sắp tới</button>
        <button type="button" className={phaseFilter==="closed"?"active":""} onClick={()=>setPhaseFilter("closed")}>Đã đóng</button>
      </div>
      <select className="solo-select" aria-label="Lọc theo lớp" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Tất cả lớp học</option>{data.courses.map(c=><option value={c.id} key={c.id}>{c.code}{c.sample?" (mẫu)":""}</option>)}</select>
    </div>
  </div>
    <div className="table-scroll"><table className="history-table"><thead><tr><th>Lớp học</th><th>Phòng học</th><th>Ngày học</th><th>Mở · Muộn · Đóng</th><th>Đã ghi nhận</th><th>Trạng thái</th><th></th></tr></thead><tbody>{sessions.map(s=>{
      const c=data.courses.find(item=>item.id===s.courseId);
      const endAt=effectiveClose(s);
      const p=phase(s,now);
      const room=s.roomId?roomsById.get(s.roomId):undefined;
      const sync=s.roomId?(now>0&&room?computeCameraSync(room,s,now):s.cameraSync):null;
      return <tr key={s.id}><td><strong>{c?.code||"—"}</strong>{!!c?.sample&&<small className="muted"> · Mẫu</small>}</td><td>{s.roomLabel?<span className="room-tag">{s.roomLabel}</span>:<span className="muted">Webcam</span>}</td><td>{date(s.starts)}</td><td className="number-cell">{time(s.starts)} · <span className="late-cell">{time(s.late)}</span> · {endAt!==null?time(endAt):"Thủ công"}</td><td>{s.present} / {s.size}</td><td><div className="status-badges"><LiveBadge session={s} now={now}/>{sync&&(p==="closed"?(sync.flagged||sync.state==="clean")&&<SyncBadge sync={sync} now={now} showOffline/>:<><CameraOnlineBadge sync={sync} now={now} roomLabel={s.roomLabel}/>{sync.state!=="unpaired"&&<SyncBadge sync={sync} now={now}/>}</>)}</div></td><td><div className="row-actions"><button className="text-btn" onClick={()=>onSelect(s)}>Xem buổi</button>{s.closed===null&&<button className="icon-btn" title="Chỉnh sửa buổi học" aria-label="Chỉnh sửa buổi học" onClick={()=>onEdit(s)}><Pencil size={15}/></button>}<button className="icon-btn danger-icon" title="Xóa buổi học" aria-label="Xóa buổi học" onClick={()=>onDelete(s)}><Trash2 size={15}/></button></div></td></tr>;
    })}</tbody></table></div>{!sessions.length&&<div className="empty"><CalendarDays/><strong>Chưa có buổi điểm danh nào phù hợp</strong></div>}</section>;
}
