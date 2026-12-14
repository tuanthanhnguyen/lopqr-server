"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X, Check, Clock3, Minus, CirclePause, CalendarClock, AlertCircle, ShieldCheck, Moon, Sun, Shield } from "lucide-react";
import { date, isCameraOnline, phase, time } from "../../lib/clock";
import { useTheme } from "../../lib/theme";
import type { CameraSyncInfo, Member, UserRole } from "../../lib/attendance-types";

export function Modal({title,subtitle,children,onClose,wide=false}:{title:string;subtitle?:string;children:ReactNode;onClose:()=>void;wide?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);
  return <dialog ref={ref} className={"modal"+(wide?" wide":"")} aria-label={title} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose();}}}>
    <div className="modal-head"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div><button className="icon-btn" aria-label="Đóng hộp thoại" onClick={onClose}><X size={20}/></button></div>{children}</dialog>;
}

export function ThemeToggle({className=""}:{className?:string}) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  return <button type="button" className={"theme-btn " + className} onClick={toggleTheme}
    aria-label={isDark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
    title={isDark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}>
    {isDark ? <Sun size={15}/> : <Moon size={15}/>}
    <span>{isDark ? "Sáng" : "Tối"}</span>
  </button>;
}

export function RoleBadge({role}:{role:UserRole}) {
  return <span className={"pill role-pill " + role}>
    {role === "admin" && <Shield size={12}/>}
    {role === "admin" ? "Quản trị viên" : "Giảng viên"}
  </span>;
}

export function LiveBadge({session,now}:{session:{starts:number;closed:number|null;closesAt?:number|null};now:number}) {
  const p=phase(session,now);
  return <span className={"pill phase-"+p}>{p==="open"?<i className="status-dot"/>:p==="scheduled"?<CalendarClock size={13}/>:<CirclePause size={13}/>}
    {p==="open"?"Đang mở":p==="scheduled"?"Chờ mở":"Đã đóng"}</span>;
}

export function CameraOnlineBadge({room,sync,now,roomLabel}:{
  room?:{issuedAt:number|null;lastSeenAt:number|null;online?:boolean}|null;
  sync?:CameraSyncInfo|null;
  now:number;
  roomLabel?:string|null;
}) {
  if(!room&&!sync)return null;
  const paired=room?room.issuedAt!==null:sync!.state!=="unpaired";
  const lastSeenAt=room?room.lastSeenAt:sync!.lastSeenAt;
  const prefix=roomLabel?"Camera phòng "+roomLabel:"Camera";
  if(!paired) {
    return <span className="pill sync-warn" title={roomLabel?"Phòng "+roomLabel+" chưa ghép camera":"Chưa ghép camera"}><AlertCircle size={13}/>Chưa ghép</span>;
  }
  const online=now>0?isCameraOnline({issuedAt:1,lastSeenAt},now):Boolean(room?room.online:sync?.online);
  if(online) {
    const tip=lastSeenAt!==null?prefix+" đang Online · Hoạt động lúc "+time(lastSeenAt)+" "+date(lastSeenAt):prefix+" đang Online";
    return <span className="pill sync-clean" title={tip}><i className="status-dot"/>Online</span>;
  }
  const tip=lastSeenAt!==null?prefix+" đang Offline · Lần cuối "+time(lastSeenAt)+" "+date(lastSeenAt):prefix+" đang Offline · Chưa từng kết nối";
  return <span className="pill cam-offline" title={tip}><i className="status-dot"/>Offline</span>;
}

export function RoomSyncBadge({room,showFallback=false}:{
  room:{issuedAt:number|null;lastSeenAt:number|null;lastCleanAt:number|null;pendingCount:number|null;reviewCount:number|null};
  showFallback?:boolean;
}) {
  if(room.issuedAt===null)return showFallback?<span className="pill phase-closed">Chưa có</span>:null;
  const pending=room.pendingCount??0;
  const review=room.reviewCount??0;
  if(review>0) {
    const label=pending>0?"Có lỗi ("+review+") · Chờ ("+pending+")":"Có lỗi ("+review+")";
    const tip=pending>0?"Camera có "+review+" lượt lỗi và "+pending+" lượt chờ đồng bộ":"Camera có "+review+" lượt lỗi";
    return <span className="pill sync-danger" title={tip}><AlertCircle size={13}/>{label}</span>;
  }
  if(pending>0) {
    return <span className="pill sync-warn" title={"Camera còn "+pending+" lượt quét chờ đồng bộ"}><Clock3 size={13}/>Chờ đồng bộ ({pending})</span>;
  }
  if(room.lastSeenAt===null)return showFallback?<span className="pill phase-closed" title="Camera chưa từng kết nối máy chủ">Chưa đồng bộ</span>:null;
  if(room.pendingCount===0&&room.reviewCount===0) {
    const tip=room.lastCleanAt!==null?"Đã đồng bộ lúc "+time(room.lastCleanAt)+" "+date(room.lastCleanAt):"Đã đồng bộ";
    return <span className="pill sync-clean" title={tip}><ShieldCheck size={13}/>Đã đồng bộ</span>;
  }
  return showFallback?<span className="pill phase-closed" title="Camera chưa gửi dữ liệu đồng bộ">Chưa rõ</span>:null;
}

export function SyncBadge({sync,now,showOffline=false,forceStale=false}:{sync?:CameraSyncInfo|null;now?:number;showOffline?:boolean;forceStale?:boolean}) {
  if(!sync)return null;
  const pending=sync.pendingCount??0;
  const review=sync.reviewCount??0;
  if(sync.state==="clean") {
    const tip=sync.lastCleanAt!==null?"Đã đồng bộ lúc "+time(sync.lastCleanAt)+" "+date(sync.lastCleanAt):"Đã đồng bộ";
    return <span className="pill sync-clean" title={tip}><ShieldCheck size={13}/>Đã đồng bộ</span>;
  }
  if(sync.state==="review"||(sync.state==="pending"&&review>0)) {
    const label=pending>0?"Có lỗi ("+review+") · Chờ ("+pending+")":"Có lỗi ("+review+")";
    const tip=pending>0?"Camera có "+review+" lượt lỗi và "+pending+" lượt chờ đồng bộ":"Camera có "+review+" lượt quét bị lỗi";
    return <span className="pill sync-danger" title={tip}><AlertCircle size={13}/>{label}</span>;
  }
  if(sync.state==="pending") {
    return <span className="pill sync-warn" title={"Camera còn "+pending+" lượt quét chờ đồng bộ"}><Clock3 size={13}/>Chờ đồng bộ ({pending})</span>;
  }
  if(sync.state==="stale") {
    if(!sync.flagged)return null;
    const online=now&&now>0?isCameraOnline({issuedAt:1,lastSeenAt:sync.lastSeenAt},now):sync.online;
    const tip=sync.lastSeenAt!==null?"Camera chưa xác nhận đồng bộ (lần cuối: "+time(sync.lastSeenAt)+" "+date(sync.lastSeenAt)+")":"Camera chưa từng kết nối máy chủ";
    if(showOffline&&!online)return <span className="pill sync-warn" title={tip}><AlertCircle size={13}/>Offline · Chưa đồng bộ</span>;
    if(showOffline||online||forceStale)return <span className="pill sync-warn" title={tip}><Clock3 size={13}/>Chưa đồng bộ</span>;
    return null;
  }
  if(sync.state==="unpaired") {
    if(!showOffline||!sync.flagged)return null;
    return <span className="pill sync-warn" title="Phòng học chưa ghép camera"><AlertCircle size={13}/>Chưa ghép</span>;
  }
  return null;
}

export function AttBadge({member,closed=false}:{member:Member;closed?:boolean}) {
  const s=member.status;
  return <span className={"pill att-"+(s||"pending")}>{s==="ontime"?<Check size={13}/>:s==="late"?<Clock3 size={13}/>:<Minus size={12}/>}
    {s==="ontime"?"Đúng giờ":s==="late"?"Đi muộn":closed?"Vắng":"Chưa quét"}</span>;
}

export function Avatar({name,code}:{name:string;code:string}) {
  const parts=name.trim().split(/\s+/);
  return <span className={"avatar student color-"+(Array.from(code).reduce((n,c)=>n+c.charCodeAt(0),0)%6)} aria-hidden="true">{parts.slice(-2).map(p=>p.charAt(0)).join("")}</span>;
}
