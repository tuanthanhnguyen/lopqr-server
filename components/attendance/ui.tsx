"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X, Check, Clock3, Minus, CirclePause, CalendarClock, AlertCircle, ShieldCheck, Moon, Sun, Shield } from "lucide-react";
import { date, phase, time } from "../../lib/clock";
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

export function SyncBadge({sync}:{sync?:CameraSyncInfo|null}) {
  if(!sync)return null;
  if(sync.state==="clean") {
    const tip=sync.lastCleanAt!==null?"Bộ nhớ đệm camera xác nhận sạch lúc "+time(sync.lastCleanAt)+" "+date(sync.lastCleanAt):"Bộ nhớ đệm camera đã đồng bộ sạch";
    return <span className="pill sync-clean" title={tip}><ShieldCheck size={13}/>Camera đồng bộ sạch</span>;
  }
  if(sync.state==="pending") {
    const n=sync.pendingCount??0;
    return <span className="pill sync-warn" title={"Camera còn "+n+" lượt quét chưa gửi lên máy chủ"}><Clock3 size={13}/>Chờ gửi ({n})</span>;
  }
  if(sync.state==="review") {
    const n=sync.reviewCount??0;
    return <span className="pill sync-danger" title={"Camera có "+n+" lượt quét bị lỗi trong hàng đợi kiểm tra"}><AlertCircle size={13}/>Cần kiểm tra ({n})</span>;
  }
  if(sync.state==="stale") {
    if(!sync.flagged)return null;
    const tip=sync.lastSeenAt!==null?"Camera chưa xác nhận bộ nhớ đệm sạch (lần kết nối cuối: "+time(sync.lastSeenAt)+" "+date(sync.lastSeenAt)+")":"Camera chưa xác nhận bộ nhớ đệm sạch";
    return <span className="pill sync-warn" title={tip}><AlertCircle size={13}/>Camera ngoại tuyến</span>;
  }
  if(sync.state==="unpaired") {
    if(!sync.flagged)return null;
    return <span className="pill sync-warn" title="Phòng học chưa được ghép mã truy cập camera"><AlertCircle size={13}/>Chưa ghép camera</span>;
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
