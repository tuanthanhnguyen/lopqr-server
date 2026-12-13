"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X, Check, Clock3, Minus, CirclePause, CalendarClock } from "lucide-react";
import { phase } from "../../lib/clock";
import type { Member } from "../../lib/attendance-types";

export function Modal({title,subtitle,children,onClose,wide=false}:{title:string;subtitle?:string;children:ReactNode;onClose:()=>void;wide?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);
  return <dialog ref={ref} className={"modal"+(wide?" wide":"")} aria-label={title} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose();}}}>
    <div className="modal-head"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div><button className="icon-btn" aria-label="Đóng hộp thoại" onClick={onClose}><X size={20}/></button></div>{children}</dialog>;
}
export function LiveBadge({session,now}:{session:{starts:number;closed:number|null;closesAt?:number|null};now:number}) {
  const p=phase(session,now);
  return <span className={"pill phase-"+p}>{p==="open"?<i className="status-dot"/>:p==="scheduled"?<CalendarClock size={13}/>:<CirclePause size={13}/>}
    {p==="open"?"Đang mở":p==="scheduled"?"Chờ mở":"Đã đóng"}</span>;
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
