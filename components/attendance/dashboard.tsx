"use client";
import { useCallback,useEffect,useRef,useState } from "react";
import { AlertCircle, BookOpen, BookOpenText, CalendarClock, CalendarDays, Camera, ChevronRight, ChevronsUpDown, CircleCheck, CircleHelp, Clock3, DoorClosed, DoorOpen, GraduationCap, History, Menu, LogOut, Code2, PanelLeft, Pencil, Plus, QrCode, ScanLine, Shield, Timer, Trash2, UserCheck, UsersRound, UserRoundMinus, X } from "lucide-react";
import { ApiError,api } from "../../lib/browser-tools";
import { computeCameraSync,date,effectiveClose,isCameraOnline,phase,time,preciseTime } from "../../lib/clock";
import type { CameraSyncInfo,Course,Member,Session,Snapshot,Student,UserRole } from "../../lib/attendance-types";
import CameraPanel from "./camera";
import CameraDevices from "./camera-devices";
import { CourseForm,ManualEntry,StudentQrModal } from "./forms";
import SysadminPanel from "./sysadmin";
import { ClassesView,HistoryView,AttendanceTable } from "./tables";
import { CameraOnlineBadge,LiveBadge,Modal,SyncBadge,ThemeToggle } from "./ui";

type Page="live"|"classes"|"history"|"cameras"|"admin";
type Dialog="create"|"edit_course"|"delete_course"|"import"|"open"|"edit"|"close"|"delete"|"delete_student"|"student_qr"|"manual"|"help"|null;
type Feedback={tone:"success"|"warn"|"error";title:string;message:string;member?:Member};
const path="/api/attendance";
const baseNavs=[
  {id:"live" as Page,slug:"diem-danh",label:"Điểm danh",icon:ScanLine},
  {id:"classes" as Page,slug:"lop-hoc",label:"Lớp học",icon:BookOpen},
  {id:"history" as Page,slug:"lich-su",label:"Lịch buổi học",icon:History},
  {id:"cameras" as Page,slug:"camera-phong-hoc",label:"Camera phòng học",icon:Camera},
];
const adminNavs=[...baseNavs,{id:"admin" as Page,slug:"quan-tri",label:"Quản trị hệ thống",icon:Shield}];
const titles:Record<Page,string>={
  live:"Điểm danh trực tiếp",
  classes:"Lớp học của tôi",
  history:"Lịch & lịch sử buổi học",
  cameras:"Camera phòng học",
  admin:"Quản trị hệ thống",
};
const subtitles:Record<Page,string>={
  live:"Quét mã QR bằng webcam hoặc theo dõi kết quả từ camera phòng học.",
  classes:"Quản lý danh sách sinh viên và lên lịch các buổi học của từng lớp.",
  history:"Theo dõi lịch học sắp tới, chỉnh sửa khung giờ hoặc xem lại kết quả từng buổi.",
  cameras:"Quản lý phòng học dùng chung, ghép camera ESP32 và xem lịch phòng.",
  admin:"Quản lý tài khoản giảng viên, dọn dẹp lớp mẫu, phòng học và dữ liệu hệ thống.",
};

function DesktopCalendar({now}:{now:number}) {
  if(!now)return <div className="header-calendar"><CalendarDays size={16}/><span>Giờ Việt Nam</span></div>;
  const weekday=new Intl.DateTimeFormat("vi-VN",{weekday:"long",timeZone:"Asia/Ho_Chi_Minh"}).format(now);
  return <div className="header-calendar"><CalendarDays size={16}/><span>{weekday}, {date(now)}</span><span className="clock-split"/><b>{time(now)}</b></div>;
}

function cacheWarningText(roomLabel:string|null,sync:CameraSyncInfo,now:number) {
  const room=roomLabel||"học";
  const review=sync.reviewCount??0;
  const pending=sync.pendingCount??0;
  if(sync.state==="review"||review>0) {
    return pending>0
      ?"Cảnh báo: Camera phòng "+room+" có "+review+" lượt lỗi và "+pending+" lượt chờ đồng bộ."
      :"Cảnh báo: Camera phòng "+room+" có "+review+" lượt quét bị lỗi.";
  }
  if(sync.state==="pending")return "Cảnh báo: Camera phòng "+room+" còn "+pending+" lượt quét chưa đồng bộ.";
  if(sync.state==="stale") {
    const online=now>0?isCameraOnline({issuedAt:1,lastSeenAt:sync.lastSeenAt},now):sync.online;
    if(!online) {
      return "Camera phòng "+room+" đang Offline"+(sync.lastSeenAt!==null?" (lần cuối "+time(sync.lastSeenAt)+" "+date(sync.lastSeenAt)+")":"")+". Các lượt quét sẽ tự đồng bộ khi camera Online lại.";
    }
    return "Camera phòng "+room+" đang chờ xác nhận đồng bộ dữ liệu.";
  }
  if(sync.state==="unpaired")return "Phòng "+room+" chưa ghép camera.";
  return "";
}

function OnboardingEmpty({onCreate,onCameras}:{onCreate:()=>void;onCameras:()=>void}) {
  return <section className="onboarding-card">
    <div className="onboarding-head">
      <div>
        <h2>Bắt đầu với LớpQR</h2>
        <p>Tài khoản của bạn chưa có lớp học nào. Tạo lớp học đầu tiên trong 3 bước đơn giản để bắt đầu điểm danh bằng webcam hoặc camera phòng học.</p>
      </div>
      <div className="toolbar-actions">
        <button className="btn primary" onClick={onCreate}><Plus size={16}/>Tạo lớp học đầu tiên</button>
        <button className="btn" onClick={onCameras}><Camera size={16}/>Quản lý phòng camera</button>
      </div>
    </div>
    <div className="onboarding-steps">
      <div className="onboarding-step"><span className="onboarding-step-num">1</span><strong>Tạo lớp &amp; nhập danh sách</strong><p>Nhập mã lớp (VD: IT3080) và dán bảng hoặc tải tệp Excel/CSV gồm MSSV, Họ tên, Lớp sinh viên.</p></div>
      <div className="onboarding-step"><span className="onboarding-step-num">2</span><strong>Chọn phòng &amp; khung giờ</strong><p>Chọn giờ vào lớp, mốc tính đi muộn, giờ tự đóng và tùy chọn lặp hàng tuần cho cả học kỳ.</p></div>
      <div className="onboarding-step"><span className="onboarding-step-num">3</span><strong>Quét QR hoặc dùng camera phòng</strong><p>Bật webcam trực tiếp trên trình duyệt hoặc gắn phòng học có sẵn camera để tự động ghi nhận.</p></div>
    </div>
  </section>;
}

function ClassPanel({course,courses,courseSessions,session,sessionSync,activeSession,now,select,selectSession,open,edit,close}:{
  course:Course;
  courses:Course[];
  courseSessions:Session[];
  session?:Session;
  sessionSync?:CameraSyncInfo|null;
  activeSession?:Session;
  now:number;
  select:(id:string)=>void;
  selectSession:(id:string)=>void;
  open:()=>void;
  edit:(s:Session)=>void;
  close:()=>void;
}) {
  const isClosed=!!session&&phase(session,now)==="closed";
  const closeAt=session?effectiveClose(session):null;
  const anotherSession=isClosed && activeSession!=null;
  return <section className="panel session-card"><div className="panel-head"><h2><CalendarClock/>{isClosed?"Thông tin buổi học":"Buổi học hiện tại"}</h2>{session&&<LiveBadge session={session} now={now}/>}</div>
    <div className="session-inner"><label className="chosen-course"><span className="course-mark"><BookOpenText size={25} strokeWidth={1.7}/></span><span className="selected-text"><strong>{course.code}{!!course.sample&&<small>Lớp mẫu</small>}</strong><span>{course.title||"Lớp học của bạn"}</span></span><ChevronsUpDown size={17}/><select value={course.id} aria-label="Chọn lớp điểm danh" onChange={e=>select(e.target.value)}>{courses.map(c=><option key={c.id} value={c.id}>{c.code}{c.sample?" (mẫu)":""}{c.title?" · "+c.title:""}</option>)}</select></label>
    {courseSessions.length>1&&<label className="session-picker"><span>Buổi học:</span>
      <select aria-label="Chọn buổi điểm danh" value={session?.id||""} onChange={e=>selectSession(e.target.value)}>
        {courseSessions.map(s=>{
          const p=phase(s,now);
          const tag=p==="open"?"Đang mở":p==="scheduled"?"Chờ mở":"Đã đóng";
          return <option key={s.id} value={s.id}>{date(s.starts)} · {time(s.starts)} ({tag})</option>;
        })}
      </select>
    </label>}
    <dl className="session-details">
      <div><dt><DoorOpen/>Phòng học</dt><dd>{session?(session.roomLabel?<span className="room-tag">{session.roomLabel}</span>:"Chỉ webcam"):"—"}</dd></div>
      {session?.roomId&&sessionSync&&<div className="session-camera-row"><dt><Camera/>Camera phòng {session.roomLabel}</dt><dd><span className="status-badges"><CameraOnlineBadge sync={sessionSync} now={now} roomLabel={session.roomLabel}/>{sessionSync.state!=="unpaired"&&<SyncBadge sync={sessionSync} now={now} forceStale={isClosed}/>}</span></dd></div>}
      <div><dt><CalendarDays/>Ngày học</dt><dd>{session?date(session.starts):"—"}</dd></div>
      <div><dt><Clock3/>Giờ mở buổi</dt><dd>{time(session?.starts)}</dd></div>
      <div><dt><Timer/>Tính đi muộn từ</dt><dd className="late-time">{time(session?.late)}{session&&date(session.late)!==date(session.starts)?" · "+date(session.late):""}</dd></div>
      <div><dt><DoorClosed/>{isClosed&&session?.closed!=null?"Đã đóng lúc":"Tự đóng lúc"}</dt><dd>{session?(closeAt!==null?time(closeAt)+(date(closeAt)!==date(session.starts)?" · "+date(closeAt):""):"Thủ công"):"—"}</dd></div>
    </dl>
    {!session?<button className="btn wide-btn light-purple" onClick={open}><Plus/>Lên lịch buổi điểm danh</button>:
    isClosed?(anotherSession?<div className="session-actions"><button className="btn light-purple" onClick={()=>select(course.id)}>Về buổi hiện tại</button><button className="btn" onClick={open}><Plus/>Lên lịch mới</button></div>:
    <button className="btn wide-btn light-purple" onClick={open}><Plus/>Lên lịch buổi mới</button>):
    <><div className="session-actions"><button className="btn close-session" onClick={close}><DoorClosed/>Đóng buổi học</button><button className="btn" onClick={()=>edit(session)} title="Chỉnh sửa buổi học"><Pencil/>Sửa</button></div>
    <button className="btn wide-btn light-purple" onClick={open}><Plus/>Lên lịch thêm buổi</button></>}
    </div></section>;
}

function Stats({members,closed}:{members:Member[];closed:boolean}) {
  const on=members.filter(m=>m.status==="ontime").length,late=members.filter(m=>m.status==="late").length;
  const total=members.length, attended=on+late;
  const pct=total>0?Math.round((attended/total)*100):0;
  const onPct=total>0?(on/total)*100:0;
  const latePct=total>0?(late/total)*100:0;
  const cards=[{name:"Sĩ số lớp",value:total,icon:UsersRound,theme:"violet"},{name:"Đúng giờ",value:on,icon:UserCheck,theme:"green"},{name:"Đi muộn",value:late,icon:Timer,theme:"amber"},{name:closed?"Vắng mặt":"Chưa quét",value:total-attended,icon:UserRoundMinus,theme:"slate"}];
  return <>
    <div className="stats">{cards.map(c=><div className={"stat "+c.theme} key={c.name}><div><span>{c.name}</span><strong>{c.value.toString().padStart(2,"0")}</strong></div><span className="stat-icon"><c.icon size={21} strokeWidth={1.8}/></span></div>)}</div>
    {total>0&&<div className="attendance-progress" aria-label="Tiến độ điểm danh">
      <span>Tỷ lệ có mặt: <b>{attended}/{total}</b> ({pct}%)</span>
      <div className="progress-track" aria-hidden="true">
        <div className="progress-fill ontime" style={{width:onPct+"%"}}/>
        <div className="progress-fill late" style={{width:latePct+"%"}}/>
      </div>
    </div>}
  </>;
}

function Notice({v,clear}:{v:Feedback;clear:()=>void}){
 return <div className={"scan-result "+v.tone} role="status"><div className="result-symbol">{v.tone==="success"?<CircleCheck/>:<AlertCircle/>}</div><div><strong>{v.title}</strong><p>{v.message}</p>{v.member&&<div className="result-times"><span>Giờ quét <b>{preciseTime(v.member.scanned)}</b></span><span>Giờ nhận <b>{preciseTime(v.member.received)}</b></span></div>}</div><button aria-label="Ẩn kết quả" className="icon-btn" onClick={clear}><X size={16}/></button></div>;
}

export default function Dashboard({username,role,onLogout,onExpired,sourceUrl}:{username:string;role:UserRole;onLogout:()=>void;onExpired:()=>void;sourceUrl?:string}) {
  const navs=role==="admin"?adminNavs:baseNavs;
  const hashPage=useCallback(():Page=>navs.find(n=>"#"+n.slug===location.hash)?.id||"live",[navs]);
  const [page,setPage]=useState<Page>("live"),[mobile,setMobile]=useState(false),[dialog,setDialog]=useState<Dialog>(null);
  const [targetSession,setTargetSession]=useState<Session|null>(null);
  const [targetCourseState,setTargetCourseState]=useState<Course|null>(null);
  const [targetStudent,setTargetStudent]=useState<Student|null>(null);
  const [data,setData]=useState<Snapshot|null>(null),[loadError,setLoadError]=useState<ApiError|null>(null),[switching,setSwitching]=useState(false);
  const [feedback,setFeedback]=useState<Feedback|null>(null),[toast,setToast]=useState(""),[closing,setClosing]=useState(false),[closeError,setCloseError]=useState("");
  const [closeSyncOverride,setCloseSyncOverride]=useState<CameraSyncInfo|null>(null);
  const [deleting,setDeleting]=useState(false),[deleteError,setDeleteError]=useState("");
  const [now,setNow]=useState(0);
  const selected=useRef({course:"",session:""}),version=useRef(0),offset=useRef(0),dataRef=useRef<Snapshot|null>(null),inFlight=useRef(false);
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null);

  const refresh=useCallback(async (course=selected.current.course,session=selected.current.session,jump=false)=>{
    if(!jump && inFlight.current)return;
    const v=++version.current;
    inFlight.current=true;
    if(jump){selected.current={course,session};setSwitching(true);setFeedback(null);}
    const params=new URLSearchParams();if(course)params.set("course",course);if(session)params.set("session",session);
    try{
      const t=performance.now(),snap=await api<Snapshot>(path+"?"+params);
      if(v!==version.current)return;
      offset.current=snap.now+Math.min(1000,(performance.now()-t)/2)-Date.now();setNow(Date.now()+offset.current);
      selected.current={course:snap.courseId||"",session:session?snap.sessionId||"":""};
      try{if(snap.courseId)localStorage.setItem("lopqr.active-course",snap.courseId);else localStorage.removeItem("lopqr.active-course");}catch{}
      dataRef.current=snap;setData(snap);setLoadError(null);
    }catch(e){if(v===version.current){setLoadError(e as ApiError);if((e as ApiError).status===401)onExpired();}}
    finally{if(v===version.current){inFlight.current=false;setSwitching(false);}}
  },[onExpired]);

  useEffect(()=>{
    setPage(hashPage());setNow(Date.now());let c="";try{c=localStorage.getItem("lopqr.active-course")||"";}catch{}
    void refresh(c,"");
    const hash=()=>{setPage(hashPage());setMobile(false);setDialog(null);setTargetSession(null);setFeedback(null);};
    window.addEventListener("hashchange",hash);
    const tick=setInterval(()=>setNow(Date.now()+offset.current),1000);
    const sync=()=>{if(!document.hidden)void refresh();};window.addEventListener("focus",sync);const poll=setInterval(sync,5000);
    return()=>{clearInterval(tick);clearInterval(poll);window.removeEventListener("hashchange",hash);window.removeEventListener("focus",sync);if(timer.current)clearTimeout(timer.current);};
  },[refresh,hashPage]);

  useEffect(()=>{
    let swipe:{mode:"open"|"close";x:number;y:number}|null=null;
    const onStart=(e:TouchEvent)=>{
      if(window.innerWidth>900||dialog||e.touches.length!==1){swipe=null;return;}
      const t=e.touches[0];
      if(!mobile&&t.clientX<=28){
        const el=e.target instanceof Element?e.target:null;
        if(!el?.closest("button,a,input,select,textarea,label"))e.preventDefault();
        swipe={mode:"open",x:t.clientX,y:t.clientY};
      }else if(mobile){
        swipe={mode:"close",x:t.clientX,y:t.clientY};
      }else{
        swipe=null;
      }
    };
    const onMove=(e:TouchEvent)=>{
      if(!swipe||e.touches.length!==1)return;
      const t=e.touches[0],dx=t.clientX-swipe.x,dy=t.clientY-swipe.y;
      if(Math.abs(dy)>42&&Math.abs(dy)>Math.abs(dx)){swipe=null;return;}
      if(swipe.mode==="open"&&dx>36&&dx>Math.abs(dy)*1.3){setMobile(true);swipe=null;}
      else if(swipe.mode==="close"&&dx<-36&&-dx>Math.abs(dy)*1.3){setMobile(false);swipe=null;}
    };
    const onEnd=()=>{swipe=null;};
    document.addEventListener("touchstart",onStart,{passive:false});
    document.addEventListener("touchmove",onMove,{passive:true});
    document.addEventListener("touchend",onEnd,{passive:true});
    document.addEventListener("touchcancel",onEnd,{passive:true});
    return()=>{
      document.removeEventListener("touchstart",onStart);
      document.removeEventListener("touchmove",onMove);
      document.removeEventListener("touchend",onEnd);
      document.removeEventListener("touchcancel",onEnd);
    };
  },[mobile,dialog]);

  function message(text:string){setToast(text);if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>setToast(""),4200);}
  function navigate(p:Page){const n=navs.find(item=>item.id===p)||navs[0];if(location.hash!=="#"+n.slug)history.replaceState(null,"","#"+n.slug);setPage(n.id);setMobile(false);setDialog(null);setTargetSession(null);setFeedback(null);window.scrollTo({top:0});}

  const course=data?.courses.find(c=>c.id===data.courseId);
  const courseSessions=course&&data?data.sessions.filter(s=>s.courseId===course.id).sort((a,b)=>b.starts-a.starts):[];
  const session=data?.sessions.find(s=>s.id===data.sessionId);
  const roomSummary=session?.roomId?data?.rooms.find(r=>r.id===session.roomId):undefined;
  const sessionSync=session?(now>0&&roomSummary?computeCameraSync(roomSummary,session,now):session.cameraSync):null;
  const sessionClosed=!!session&&phase(session,now)==="closed";
  const enabled=!!session&&phase(session,now)==="open"&&!switching;
  const activeSession=course&&data?(data.sessions.find(s=>s.courseId===course.id&&phase(s,now)==="open")||data.sessions.find(s=>s.courseId===course.id&&phase(s,now)==="scheduled")):undefined;

  function selectCourse(c:string,p?:Page){if(p)navigate(p);setMobile(false);void refresh(c,"",true);}
  function selectSession(sid:string){if(!course)return;void refresh(course.id,sid,true);}
  function show(d:Dialog){setCloseError("");setCloseSyncOverride(null);setDeleteError("");setTargetSession(null);setTargetCourseState(null);setTargetStudent(null);setDialog(d);setMobile(false);}
  function openEdit(s:Session){setCloseError("");setTargetSession(s);setDialog("edit");setMobile(false);}
  function openDelete(s:Session){setDeleteError("");setTargetSession(s);setDialog("delete");setMobile(false);}
  function openEditCourse(c:Course){setTargetCourseState(c);setDialog("edit_course");setMobile(false);}
  function openDeleteCourse(c:Course){setDeleteError("");setTargetCourseState(c);setDialog("delete_course");setMobile(false);}
  function openDeleteStudent(s:Student){setDeleteError("");setTargetStudent(s);setDialog("delete_student");setMobile(false);}
  function openStudentQr(s:Student){setTargetStudent(s);setDialog("student_qr");setMobile(false);}

  async function submit(input:Record<string,unknown>){
    const r=await api<{courseId:string;sessionId?:string;sessionIds?:string[];count?:number}>(path,input);const action=input.action;
    setDialog(null);setTargetSession(null);setTargetCourseState(null);
    const createdCount=Array.isArray(r.sessionIds)?r.sessionIds.length:r.sessionId?1:0;
    if(action==="update_course"){
      await refresh(r.courseId,selected.current.session,true);
      message("Đã cập nhật thông tin lớp học.");
      return;
    }
    if(action==="update_session"){
      await refresh(page==="live"?r.courseId:selected.current.course,page==="live"?r.sessionId||"":selected.current.session,true);
      message("Đã cập nhật lịch buổi học.");
      return;
    }
    if(action!=="import")navigate(action==="create"&&!r.sessionId?"classes":"live");
    await refresh(r.courseId,r.sessionId||"",true);
    if(action==="create"){
      message(createdCount>1?"Đã tạo lớp "+String(input.code).toUpperCase()+" và lên lịch "+createdCount+" buổi hàng tuần.":"Đã tạo lớp "+String(input.code).toUpperCase()+".");
    }else if(action==="import"){
      message("Đã thêm "+(r.count??0)+" sinh viên mới.");
    }else if(createdCount>1){
      message("Đã lên lịch "+createdCount+" buổi điểm danh hàng tuần.");
    }else{
      message("Đã tạo buổi điểm danh.");
    }
  }

  async function closeSession(force=false){
    if(!session||closing)return;setClosing(true);setCloseError("");
    try{
      const r=await api<{courseId:string;sessionId:string;cacheFlagged?:boolean}>(path,{action:"close",sessionId:session.id,...(force?{force:true}:{})});
      setDialog(null);setCloseSyncOverride(null);
      await refresh(session.courseId,session.id,true);
      message(r.cacheFlagged?"Đã đóng buổi học và gắn cờ chờ camera đồng bộ.":"Đã đóng buổi học và lưu kết quả.");
    }catch(e){
      const err=e as ApiError;
      const detail=err.detail as {code?:string;cameraSync?:CameraSyncInfo}|undefined;
      if(err.status===409&&detail?.code==="cache_not_clean"){
        if(detail.cameraSync)setCloseSyncOverride(detail.cameraSync);
        setCloseError(err.message);
        await refresh(session.courseId,session.id);
      }else{
        setCloseError(err.message);
      }
    }finally{setClosing(false);}
  }

  async function deleteSession(){
    if(!targetSession||deleting)return;setDeleting(true);setDeleteError("");
    try{
      const r=await api<{courseId:string;deleted?:string}>(path,{action:"delete_session",sessionId:targetSession.id});
      const wasCurrent=selected.current.session===targetSession.id;
      setDialog(null);setTargetSession(null);
      await refresh(wasCurrent?r.courseId:selected.current.course,wasCurrent?"":selected.current.session,true);
      message("Đã xóa buổi học.");
    }catch(e){setDeleteError((e as Error).message);}finally{setDeleting(false);}
  }

  async function deleteCourse(){
    if(!targetCourseState||deleting)return;setDeleting(true);setDeleteError("");
    try{
      await api(path,{action:"delete_course",courseId:targetCourseState.id});
      const deletedCode=targetCourseState.code;
      setDialog(null);setTargetCourseState(null);
      await refresh("","",true);
      message("Đã xóa lớp "+deletedCode+".");
    }catch(e){setDeleteError((e as Error).message);}finally{setDeleting(false);}
  }

  async function deleteStudent(){
    if(!targetStudent||!course||deleting)return;setDeleting(true);setDeleteError("");
    try{
      await api(path,{action:"delete_student",courseId:course.id,mssv:targetStudent.mssv});
      const removed=targetStudent.name;
      setDialog(null);setTargetStudent(null);
      await refresh(course.id,selected.current.session,true);
      message("Đã xóa sinh viên "+removed+" khỏi lớp.");
    }catch(e){setDeleteError((e as Error).message);}finally{setDeleting(false);}
  }

  async function onRead(raw:string){
    const active=dataRef.current?.sessionId;if(!active||!enabled)return;
    const scanned=Math.round(Date.now()+offset.current);
    try{
      const {member}=await api<{member:Member}>(path,{action:"scan",sessionId:active,raw,scanned});
      if(dataRef.current?.sessionId!==active)return;
      setFeedback({tone:"success",title:member.status==="late"?"Đã ghi nhận · Đi muộn":"Đã ghi nhận · Đúng giờ",message:member.name+" · "+member.mssv+" · "+member.group,member});
      await refresh();
    }catch(e){
      if(dataRef.current?.sessionId!==active)return;const err=e as ApiError,m=err.detail?.member;
      setFeedback({tone:m?"warn":"error",title:m?"Quét trùng · Đã điểm danh":"Chưa ghi nhận",message:m?m.name+" · "+m.mssv+" · Giữ kết quả lần đầu ("+(m.status==="late"?"đi muộn":"đúng giờ")+")":err.message,member:m});
      if(err.status===409)await refresh();
    }
  }

  const targetCourse=targetSession?data?.courses.find(c=>c.id===targetSession.courseId):undefined;
  const formCourse=dialog==="edit"?targetCourse||course:dialog==="edit_course"?targetCourseState||course:course;

  return <div className="app-shell">
    {mobile&&<button className="mobile-shade" onClick={()=>setMobile(false)} aria-label="Đóng điều hướng"/>}
    <aside className={"sidebar "+(mobile?"opened":"")}><a className="brand" href="#diem-danh" onClick={e=>{e.preventDefault();navigate("live");}}><span className="brand-icon"><QrCode size={25} strokeWidth={2.25}/></span><span>Lớp<span className="brand-accent">QR</span></span></a>
    <div className="nav-area"><div className="nav-label">{role==="admin"?"Quản trị & Giảng dạy":"Không gian giảng viên"}</div><nav>{navs.map(n=><a key={n.id} href={"#"+n.slug} aria-current={page===n.id?"page":undefined} className={"nav-link "+(page===n.id?"active":"")} onClick={e=>{e.preventDefault();navigate(n.id);}}><n.icon size={19}/>{n.label}</a>)}</nav>
    <div className="side-divider"/><div className="nav-label side-class-label">Lớp của tôi<button aria-label="Tạo lớp học" title="Tạo lớp học" onClick={()=>show("create")}><Plus size={16}/></button></div>
    <div className="side-classes">{data?.courses.length?data.courses.slice(0,7).map(c=><button key={c.id} className={"side-class "+(c.id===course?.id?"chosen":"")} onClick={()=>selectCourse(c.id,"live")}><i/>{c.code}{!!c.sample&&<small>Mẫu</small>}</button>):<span className="muted" style={{fontSize:".78rem",padding:"4px 12px",display:"block"}}>Chưa có lớp học</span>}</div></div>
    <div className="side-bottom">{sourceUrl&&<a className="nav-link help-link" href={sourceUrl} download><Code2 size={18}/>Mã nguồn LớpQR</a>}<button className="nav-link help-link" onClick={()=>show("help")}><CircleHelp size={18}/>Hướng dẫn sử dụng</button><div className="profile"><span className="avatar instructor">{role==="admin"?<Shield size={19}/>:<GraduationCap size={20}/>}</span><div><strong>{username}</strong><span>{role==="admin"?"Quản trị viên":"Giảng viên"}</span></div><button className="icon-btn profile-logout" aria-label="Đăng xuất" title="Đăng xuất" onClick={onLogout}><LogOut size={17}/></button></div></div></aside>
    <div className="main-wrap"><header className="topbar"><div className="crumb"><button className="menu-button icon-btn" onClick={()=>setMobile(true)} aria-label="Mở điều hướng"><Menu size={21}/></button><PanelLeft size={17} className="crumb-icon"/><span>Không gian làm việc</span><ChevronRight size={14}/><strong>{navs.find(n=>n.id===page)?.label}</strong></div><div className="topbar-right"><ThemeToggle/><DesktopCalendar now={now}/></div></header>
    <main><div className="page-title"><div><h1>{page==="live"&&sessionClosed?"Kết quả buổi học":titles[page]}</h1><p>{page==="live"&&sessionClosed?"Xem lại các lượt điểm danh của buổi học đã đóng.":subtitles[page]}</p></div>{page!=="cameras"&&page!=="admin"&&<button className="btn primary create-btn" onClick={()=>show("create")}><Plus/>Tạo lớp học</button>}</div>
    {loadError&&<div className="load-error" role="alert"><AlertCircle size={19}/><span>{loadError.message}</span>{loadError.status===401?<button className="text-btn" onClick={onExpired}>Đăng nhập</button>:<button className="text-btn" onClick={()=>void refresh()}>Thử lại</button>}</div>}
    {!data?<div className="loading-pane" aria-busy={!loadError}>{!loadError&&<><div className="skeleton-card"/><span>Đang mở sổ điểm danh…</span></>}</div>:
    page==="admin"&&role==="admin"?<SysadminPanel currentUsername={username} now={now} onDataChanged={()=>void refresh("","",false)} onExpired={onExpired}/>:
    page==="cameras"?<CameraDevices data={data} now={now} onRoomsChange={()=>void refresh()} onExpired={onExpired}/>:
    !course?<OnboardingEmpty onCreate={()=>show("create")} onCameras={()=>navigate("cameras")}/>:
    page==="live"?<>
    <div className="live-deck"><CameraPanel enabled={enabled&&!dialog} sessionId={data.sessionId} onRead={onRead} manual={()=>show("manual")}/>
    <ClassPanel course={course} courses={data.courses} courseSessions={courseSessions} session={session} sessionSync={sessionSync} activeSession={activeSession} now={now} select={c=>selectCourse(c)} selectSession={selectSession} open={()=>show("open")} edit={openEdit} close={()=>show("close")}/></div>
    {session&&phase(session,now)==="scheduled"&&<div className="state-note"><CalendarClock size={18}/>Buổi học sẽ mở lúc {time(session.starts)} ngày {date(session.starts)}{session.roomLabel?" tại phòng "+session.roomLabel:""}.</div>}
    {!session&&<div className="state-note"><CalendarClock size={18}/>Lên lịch buổi điểm danh để bắt đầu quét QR.</div>}
    {sessionSync?.flagged&&<div className={"cache-warning "+((sessionSync.state==="review"||(sessionSync.reviewCount??0)>0)?"danger":"warn")} role="alert"><AlertCircle size={18}/><span>{cacheWarningText(session.roomLabel,sessionSync,now)}</span></div>}
    {feedback&&<Notice v={feedback} clear={()=>setFeedback(null)}/>}
    <Stats members={data.members} closed={sessionClosed}/><AttendanceTable course={course} session={session} members={data.members} now={now} onImport={()=>show("import")}/></>:
    page==="classes"?<ClassesView data={data} course={course} now={now} onSelect={c=>selectCourse(c)} onImport={()=>show("import")} onLive={c=>selectCourse(c,"live")} onOpen={()=>show("open")} onEditCourse={openEditCourse} onDeleteCourse={openDeleteCourse} onDeleteStudent={openDeleteStudent} onShowQr={openStudentQr}/>:
    <HistoryView data={data} now={now} onSelect={s=>{navigate("live");void refresh(s.courseId,s.id,true);}} onEdit={openEdit} onDelete={openDelete}/>}
    </main></div>

    {(dialog==="create"||dialog==="edit_course"||dialog==="import"||dialog==="open"||dialog==="edit")&&<CourseForm key={dialog==="edit"?"edit-"+(targetSession?.id||""):dialog==="edit_course"?"edit-c-"+(targetCourseState?.id||""):dialog} type={dialog} course={formCourse} session={dialog==="edit"?targetSession||undefined:undefined} rooms={data?.rooms||[]} now={now||Date.now()} submit={submit} onClose={()=>{setDialog(null);setTargetSession(null);setTargetCourseState(null);}}/>}
    {dialog==="manual"&&<ManualEntry onRead={onRead} onClose={()=>setDialog(null)}/>}
    {dialog==="student_qr"&&targetStudent&&<StudentQrModal student={targetStudent} onClose={()=>{setDialog(null);setTargetStudent(null);}}/>}

    {dialog==="close"&&session&&course&&(()=>{
      const modalSync=closeSyncOverride??sessionSync;
      const needsForce=Boolean(session.roomId&&modalSync?.flagged);
      return <Modal title="Đóng buổi học?" subtitle={"Lớp "+course.code+" · "+date(session.starts)} onClose={()=>{if(!closing){setDialog(null);setCloseSyncOverride(null);}}}><div className="modal-body">
        <p>Đã ghi nhận <strong>{data?.members.filter(m=>m.scanned!==null).length}/{data?.members.length}</strong> sinh viên. Sau khi đóng, buổi học chỉ nhận các lượt camera đã quét trước giờ đóng và gửi bù trong vòng 24 giờ.</p>
        {session.roomId&&modalSync?.state==="clean"&&<div className="cache-modal-note clean"><CircleCheck size={17}/><span>Camera phòng <strong>{session.roomLabel}</strong> đã đồng bộ{modalSync.lastCleanAt!==null?" lúc "+time(modalSync.lastCleanAt):""}.</span></div>}
        {needsForce&&modalSync&&<div className={"cache-modal-note "+((modalSync.state==="review"||(modalSync.reviewCount??0)>0)?"danger":"warn")} role="alert"><AlertCircle size={17}/><div><strong>Cảnh báo camera chưa đồng bộ xong</strong><p>{cacheWarningText(session.roomLabel,modalSync,now)} Nếu đóng ngay, buổi học sẽ được gắn cờ để theo dõi cho tới khi camera xác nhận đã đồng bộ.</p></div></div>}
        {closeError&&<p className="form-error">{closeError}</p>}
      </div><div className="modal-footer"><button className="btn" disabled={closing} onClick={()=>{setDialog(null);setCloseSyncOverride(null);}}>Quay lại</button><button className="btn danger" disabled={closing} onClick={()=>void closeSession(needsForce)}><DoorClosed/>{closing?"Đang đóng…":needsForce?"Vẫn đóng & gắn cờ":"Đóng buổi học"}</button></div></Modal>;
    })()}

    {dialog==="delete"&&targetSession&&<Modal title="Xóa buổi học?" subtitle={[targetCourse?.code,date(targetSession.starts),time(targetSession.starts)].filter(Boolean).join(" · ")} onClose={()=>{if(!deleting){setDialog(null);setTargetSession(null);}}}><div className="modal-body"><p>Buổi học này và dữ liệu điểm danh của buổi (<strong>{targetSession.present}/{targetSession.size}</strong> sinh viên đã ghi nhận) sẽ bị xóa vĩnh viễn.</p>{deleteError&&<p className="form-error">{deleteError}</p>}</div><div className="modal-footer"><button className="btn" disabled={deleting} onClick={()=>{setDialog(null);setTargetSession(null);}}>Quay lại</button><button className="btn danger" disabled={deleting} onClick={deleteSession}><Trash2/>{deleting?"Đang xóa…":"Xóa buổi học"}</button></div></Modal>}

    {dialog==="delete_course"&&targetCourseState&&<Modal title="Xóa lớp học?" subtitle={[targetCourseState.code,targetCourseState.title].filter(Boolean).join(" · ")} onClose={()=>{if(!deleting){setDialog(null);setTargetCourseState(null);}}}><div className="modal-body"><p>Lớp <strong>{targetCourseState.code}</strong> cùng toàn bộ danh sách sinh viên (<strong>{targetCourseState.size}</strong> SV) và mọi buổi điểm danh của lớp sẽ bị xóa vĩnh viễn.</p>{deleteError&&<p className="form-error">{deleteError}</p>}</div><div className="modal-footer"><button className="btn" disabled={deleting} onClick={()=>{setDialog(null);setTargetCourseState(null);}}>Quay lại</button><button className="btn danger" disabled={deleting} onClick={deleteCourse}><Trash2/>{deleting?"Đang xóa…":"Xóa lớp học"}</button></div></Modal>}

    {dialog==="delete_student"&&targetStudent&&course&&<Modal title="Xóa sinh viên khỏi lớp?" subtitle={course.code} onClose={()=>{if(!deleting){setDialog(null);setTargetStudent(null);}}}><div className="modal-body"><p>Sinh viên <strong>{targetStudent.name}</strong> ({targetStudent.mssv}) sẽ bị xóa khỏi danh sách lớp <strong>{course.code}</strong> và các buổi chưa đóng chưa điểm danh.</p>{deleteError&&<p className="form-error">{deleteError}</p>}</div><div className="modal-footer"><button className="btn" disabled={deleting} onClick={()=>{setDialog(null);setTargetStudent(null);}}>Quay lại</button><button className="btn danger" disabled={deleting} onClick={deleteStudent}><Trash2/>{deleting?"Đang xóa…":"Xóa sinh viên"}</button></div></Modal>}

    {dialog==="help"&&<Modal title="Hướng dẫn điểm danh" onClose={()=>setDialog(null)}><div className="modal-body help-content"><div><BookOpen/><p><strong>Chuẩn bị lớp học</strong>Chọn “Tạo lớp học”, nhập mã học phần rồi tải Excel/CSV hoặc dán ba cột MSSV, họ tên và lớp sinh viên.</p></div><div><CalendarClock/><p><strong>Lên lịch phòng học &amp; lặp hàng tuần</strong>Chọn phòng học dùng chung, giờ bắt đầu lớp, thời gian mở trước, mốc tính đi muộn, giờ tự đóng và số tuần lặp lại. Có thể chỉnh sửa hoặc xóa từng tuần nghỉ lễ ở mục Lịch buổi học.</p></div><div><Camera/><p><strong>Quét bằng webcam hoặc camera phòng</strong>Dùng webcam trực tiếp trên trình duyệt hoặc ghép camera phòng học một lần ở mục Camera phòng học; máy chủ sẽ tự khớp lượt quét theo phòng và khung giờ.</p></div><div><History/><p><strong>Lưu &amp; xuất kết quả</strong>Giờ quét là lúc đọc được mã, giờ nhận do máy chủ ghi. Buổi học tự động đóng theo lịch hoặc khi bấm “Đóng buổi học”.</p></div></div><div className="modal-footer"><button className="btn primary" onClick={()=>setDialog(null)}>Đã hiểu</button></div></Modal>}
    {toast&&<div className="toast" role="status"><CircleCheck size={18}/>{toast}<button className="icon-btn" aria-label="Ẩn thông báo" onClick={()=>setToast("")}><X size={14}/></button></div>}
  </div>;
}
