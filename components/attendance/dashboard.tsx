"use client";
import { useCallback,useEffect,useRef,useState } from "react";
import { AlertCircle, BookOpen, BookOpenText, CalendarClock, CalendarDays, Camera, ChevronRight, ChevronsUpDown, CircleCheck, CircleHelp, Clock3, DoorClosed, DoorOpen, GraduationCap, History, Menu, LogOut, Code2, PanelLeft, Pencil, Plus, QrCode, ScanLine, Timer, Trash2, UserCheck, UsersRound, UserRoundMinus, X } from "lucide-react";
import { ApiError,api } from "../../lib/browser-tools";
import { date,effectiveClose,phase,time,preciseTime } from "../../lib/clock";
import type { CameraSyncInfo,Course,Member,Session,Snapshot } from "../../lib/attendance-types";
import CameraPanel from "./camera";
import CameraDevices from "./camera-devices";
import { CourseForm,ManualEntry,SampleQr } from "./forms";
import { ClassesView,HistoryView,AttendanceTable } from "./tables";
import { LiveBadge,Modal,SyncBadge } from "./ui";

type Page="live"|"classes"|"history"|"cameras";
type Dialog="create"|"import"|"open"|"edit"|"close"|"delete"|"manual"|"qr"|"help"|null;
type Feedback={tone:"success"|"warn"|"error";title:string;message:string;member?:Member};
const path="/api/attendance",navs=[{id:"live" as Page,slug:"diem-danh",label:"Điểm danh",icon:ScanLine},{id:"classes" as Page,slug:"lop-hoc",label:"Lớp học",icon:BookOpen},{id:"history" as Page,slug:"lich-su",label:"Lịch buổi học",icon:History},{id:"cameras" as Page,slug:"camera-phong-hoc",label:"Camera phòng học",icon:Camera}];
const titles={live:"Điểm danh trực tiếp",classes:"Lớp học của tôi",history:"Lịch & lịch sử buổi học",cameras:"Camera phòng học"};
const subtitles={live:"Quét mã QR và theo dõi kết quả điểm danh của sinh viên.",classes:"Quản lý danh sách sinh viên và lên lịch các buổi học của từng lớp.",history:"Theo dõi lịch học sắp tới, chỉnh sửa khung giờ hoặc xem lại kết quả từng buổi.",cameras:"Ghép camera theo phòng học dùng chung và xem lịch khớp tự động của phòng."};
function hashPage():Page{return navs.find(n=>"#"+n.slug===location.hash)?.id||"live";}
function DesktopCalendar({now}:{now:number}) {
  if(!now)return <div className="header-calendar"><CalendarDays size={16}/><span>Giờ Việt Nam</span></div>;
  const weekday=new Intl.DateTimeFormat("vi-VN",{weekday:"long",timeZone:"Asia/Ho_Chi_Minh"}).format(now);
  return <div className="header-calendar"><CalendarDays size={16}/><span>{weekday}, {date(now)}</span><span className="clock-split"/><b>{time(now)}</b></div>;
}
function cacheWarningText(roomLabel:string|null,sync:CameraSyncInfo) {
  const room=roomLabel||"học";
  if(sync.state==="pending")return "Cảnh báo: Camera phòng "+room+" vẫn còn "+(sync.pendingCount??0)+" lượt quét chưa gửi lên máy chủ.";
  if(sync.state==="review")return "Cảnh báo: Camera phòng "+room+" có "+(sync.reviewCount??0)+" lượt quét bị lỗi trong hàng đợi kiểm tra.";
  if(sync.state==="stale")return "Cảnh báo: Chưa nhận được xác nhận bộ nhớ đệm sạch từ camera phòng "+room+" (thiết bị có thể đang ngoại tuyến). Lượt quét trước giờ đóng sẽ tự cập nhật khi camera trực tuyến lại.";
  if(sync.state==="unpaired")return "Phòng "+room+" chưa được ghép mã truy cập camera.";
  return "";
}
function ClassPanel({course,courses,session,activeSession,now,select,open,edit,close}:{course:Course;courses:Course[];session?:Session;activeSession?:Session;now:number;select:(id:string)=>void;open:()=>void;edit:(s:Session)=>void;close:()=>void}) {
  const isClosed=!!session&&phase(session,now)==="closed";
  const closeAt=session?effectiveClose(session):null;
  const anotherSession=isClosed && activeSession!=null;
  return <section className="panel session-card"><div className="panel-head"><h2><CalendarClock/>{isClosed?"Thông tin buổi học":"Buổi học hiện tại"}</h2>{session&&<div className="badge-group"><LiveBadge session={session} now={now}/><SyncBadge sync={session.cameraSync}/></div>}</div>
    <div className="session-inner"><label className="chosen-course"><span className="course-mark"><BookOpenText size={26} strokeWidth={1.7}/></span><span className="selected-text"><strong>{course.code}{!!course.sample&&<small>Lớp mẫu</small>}</strong><span>{course.title||"Lớp học của bạn"}</span></span><ChevronsUpDown size={17}/><select value={course.id} aria-label="Chọn lớp điểm danh" onChange={e=>select(e.target.value)}>{courses.map(c=><option key={c.id} value={c.id}>{c.code}{c.sample?" (mẫu)":""}{c.title?" · "+c.title:""}</option>)}</select></label>
    <dl className="session-details">
      <div><dt><DoorOpen/>Phòng học</dt><dd>{session?(session.roomLabel?<span className="room-tag">{session.roomLabel}</span>:"Chỉ webcam"):"—"}</dd></div>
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
  const cards=[{name:"Sĩ số lớp",value:members.length,icon:UsersRound,theme:"violet"},{name:"Đúng giờ",value:on,icon:UserCheck,theme:"green"},{name:"Đi muộn",value:late,icon:Timer,theme:"amber"},{name:closed?"Vắng mặt":"Chưa quét",value:members.length-on-late,icon:UserRoundMinus,theme:"slate"}];
  return <div className="stats">{cards.map(c=><div className={"stat "+c.theme} key={c.name}><div><span>{c.name}</span><strong>{c.value.toString().padStart(2,"0")}</strong></div><span className="stat-icon"><c.icon size={21} strokeWidth={1.8}/></span></div>)}</div>;
}
function Notice({v,clear}:{v:Feedback;clear:()=>void}){
 return <div className={"scan-result "+v.tone} role="status"><div className="result-symbol">{v.tone==="success"?<CircleCheck/>:<AlertCircle/>}</div><div><strong>{v.title}</strong><p>{v.message}</p>{v.member&&<div className="result-times"><span>Giờ quét <b>{preciseTime(v.member.scanned)}</b></span><span>Giờ nhận <b>{preciseTime(v.member.received)}</b></span></div>}</div><button aria-label="Ẩn kết quả" className="icon-btn" onClick={clear}><X size={16}/></button></div>;
}
export default function Dashboard({username,onLogout,onExpired,sourceUrl}:{username:string;onLogout:()=>void;onExpired:()=>void;sourceUrl?:string}) {
  const [page,setPage]=useState<Page>("live"),[mobile,setMobile]=useState(false),[dialog,setDialog]=useState<Dialog>(null);
  const [targetSession,setTargetSession]=useState<Session|null>(null);
  const [data,setData]=useState<Snapshot|null>(null),[loadError,setLoadError]=useState<ApiError|null>(null),[switching,setSwitching]=useState(false);
  const [feedback,setFeedback]=useState<Feedback|null>(null),[toast,setToast]=useState(""),[closing,setClosing]=useState(false),[closeError,setCloseError]=useState("");
  const [closeSyncOverride,setCloseSyncOverride]=useState<CameraSyncInfo|null>(null);
  const [deleting,setDeleting]=useState(false),[deleteError,setDeleteError]=useState("");
  const [now,setNow]=useState(0);
  const selected=useRef({course:"",session:""}),version=useRef(0),offset=useRef(0),dataRef=useRef<Snapshot|null>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const refresh=useCallback(async (course=selected.current.course,session=selected.current.session,jump=false)=>{
    const v=++version.current;if(jump){selected.current={course,session};setSwitching(true);setFeedback(null);}
    const params=new URLSearchParams();if(course)params.set("course",course);if(session)params.set("session",session);
    try{
      const t=performance.now(),snap=await api<Snapshot>(path+"?"+params);
      if(v!==version.current)return;
      offset.current=snap.now+Math.min(1000,(performance.now()-t)/2)-Date.now();setNow(Date.now()+offset.current);
      selected.current={course:snap.courseId,session:session?snap.sessionId||"":""};
      try{localStorage.setItem("lopqr.active-course",snap.courseId);}catch{}
      dataRef.current=snap;setData(snap);setLoadError(null);
    }catch(e){if(v===version.current){setLoadError(e as ApiError);if((e as ApiError).status===401)onExpired();}}
    finally{if(v===version.current)setSwitching(false);}
  },[onExpired]);
  useEffect(()=>{
    setPage(hashPage());setNow(Date.now());let c="";try{c=localStorage.getItem("lopqr.active-course")||"";}catch{}
    void refresh(c,"");const hash=()=>{setPage(hashPage());setMobile(false);setDialog(null);setTargetSession(null);setFeedback(null);};window.addEventListener("hashchange",hash);
    const tick=setInterval(()=>setNow(Date.now()+offset.current),1000);
    const sync=()=>{if(!document.hidden)void refresh();};window.addEventListener("focus",sync);const poll=setInterval(sync,20000);
    return()=>{clearInterval(tick);clearInterval(poll);window.removeEventListener("hashchange",hash);window.removeEventListener("focus",sync);if(timer.current)clearTimeout(timer.current);};
  },[refresh]);
  function message(text:string){setToast(text);if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>setToast(""),4200);}
  function navigate(p:Page){const n=navs.find(n=>n.id===p)!;if(location.hash!=="#"+n.slug)history.pushState(null,"","#"+n.slug);setPage(p);setMobile(false);setDialog(null);setTargetSession(null);setFeedback(null);window.scrollTo({top:0});}
  const course=data?.courses.find(c=>c.id===data.courseId),session=data?.sessions.find(s=>s.id===data.sessionId);
  const sessionClosed=!!session&&phase(session,now)==="closed";
  const enabled=!!session&&phase(session,now)==="open"&&!switching;
  const activeSession=course&&data?(data.sessions.find(s=>s.courseId===course.id&&phase(s,now)==="open")||data.sessions.find(s=>s.courseId===course.id&&phase(s,now)==="scheduled")):undefined;
  function selectCourse(c:string,p?:Page){if(p)navigate(p);setMobile(false);void refresh(c,"",true);}
  function show(d:Dialog){setCloseError("");setCloseSyncOverride(null);setDeleteError("");setTargetSession(null);setDialog(d);setMobile(false);}
  function openEdit(s:Session){setCloseError("");setTargetSession(s);setDialog("edit");setMobile(false);}
  function openDelete(s:Session){setDeleteError("");setTargetSession(s);setDialog("delete");setMobile(false);}
  async function submit(input:Record<string,unknown>){
    const r=await api<{courseId:string;sessionId?:string;sessionIds?:string[];count?:number}>(path,input);const action=input.action;
    setDialog(null);setTargetSession(null);
    const createdCount=Array.isArray(r.sessionIds)?r.sessionIds.length:r.sessionId?1:0;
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
      message(r.cacheFlagged?"Đã đóng buổi học và gắn cờ chờ camera đồng bộ sạch.":"Đã đóng buổi học và lưu kết quả.");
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
  return <div className="app-shell">
    {mobile&&<button className="mobile-shade" onClick={()=>setMobile(false)} aria-label="Đóng điều hướng"/>}
    <aside className={"sidebar "+(mobile?"opened":"")}><a className="brand" href="#diem-danh" onClick={e=>{e.preventDefault();navigate("live");}}><span className="brand-icon"><QrCode size={25} strokeWidth={2.25}/></span><span>Lớp<span className="brand-accent">QR</span></span></a>
    <div className="nav-area"><div className="nav-label">Không gian giảng viên</div><nav>{navs.map(n=><a key={n.id} href={"#"+n.slug} aria-current={page===n.id?"page":undefined} className={"nav-link "+(page===n.id?"active":"")} onClick={e=>{e.preventDefault();navigate(n.id);}}><n.icon size={19}/>{n.label}</a>)}</nav>
    <div className="side-divider"/><div className="nav-label side-class-label">Lớp của tôi<button aria-label="Tạo lớp học" onClick={()=>show("create")}><Plus size={16}/></button></div>
    <div className="side-classes">{data?.courses.slice(0,7).map(c=><button key={c.id} className={"side-class "+(c.id===course?.id?"chosen":"")} onClick={()=>selectCourse(c.id,"live")}><i/>{c.code}{!!c.sample&&<small>Mẫu</small>}</button>)}</div></div>
    <div className="side-bottom">{sourceUrl&&<a className="nav-link help-link" href={sourceUrl} download><Code2 size={18}/>Mã nguồn LớpQR</a>}<button className="nav-link help-link" onClick={()=>show("help")}><CircleHelp size={18}/>Hướng dẫn sử dụng</button><div className="profile"><span className="avatar instructor"><GraduationCap size={20}/></span><div><strong>{username}</strong><span>Giảng viên</span></div><button className="icon-btn profile-logout" aria-label="Đăng xuất" title="Đăng xuất" onClick={onLogout}><LogOut size={17}/></button></div></div></aside>
    <div className="main-wrap"><header className="topbar"><div className="crumb"><button className="menu-button icon-btn" onClick={()=>setMobile(true)} aria-label="Mở điều hướng"><Menu size={21}/></button><PanelLeft size={17} className="crumb-icon"/><span>Không gian làm việc</span><ChevronRight size={14}/><strong>{navs.find(n=>n.id===page)?.label}</strong></div><DesktopCalendar now={now}/></header>
    <main><div className="page-title"><div><h1>{page==="live"&&sessionClosed?"Kết quả buổi học":titles[page]}</h1><p>{page==="live"&&sessionClosed?"Xem lại các lượt điểm danh của buổi học đã đóng.":subtitles[page]}</p></div>{page!=="cameras"&&<button className="btn primary create-btn" onClick={()=>show("create")}><Plus/>Tạo lớp học</button>}</div>
    {loadError&&<div className="load-error" role="alert"><AlertCircle size={19}/><span>{loadError.message}</span>{loadError.status===401?<button className="text-btn" onClick={onExpired}>Đăng nhập</button>:<button className="text-btn" onClick={()=>void refresh()}>Thử lại</button>}</div>}
    {!data||!course?<div className="loading-pane" aria-busy={!loadError}>{!loadError&&<><div className="skeleton-card"/><span>Đang mở sổ điểm danh…</span></>}</div>:
    page==="cameras"?<CameraDevices data={data} now={now} onRoomsChange={()=>void refresh()} onExpired={onExpired}/>:page==="live"?<>
    <div className="live-deck"><CameraPanel enabled={enabled&&!dialog} sessionId={data.sessionId} onRead={onRead} manual={()=>show("manual")} samples={()=>show("qr")} hasStudents={!!data.members.length}/>
    <ClassPanel course={course} courses={data.courses} session={session} activeSession={activeSession} now={now} select={c=>selectCourse(c)} open={()=>show("open")} edit={openEdit} close={()=>show("close")}/></div>
    {session&&phase(session,now)==="scheduled"&&<div className="state-note"><CalendarClock size={18}/>Buổi học sẽ mở lúc {time(session.starts)} ngày {date(session.starts)}{session.roomLabel?" tại phòng "+session.roomLabel:""}.</div>}
    {!session&&<div className="state-note"><CalendarClock size={18}/>Lên lịch buổi điểm danh để bắt đầu quét QR.</div>}
    {session?.cameraSync?.flagged&&<div className={"cache-warning "+(session.cameraSync.state==="review"?"danger":"warn")} role="alert"><AlertCircle size={18}/><span>{cacheWarningText(session.roomLabel,session.cameraSync)}</span></div>}
    {feedback&&<Notice v={feedback} clear={()=>setFeedback(null)}/>}
    <Stats members={data.members} closed={sessionClosed}/><AttendanceTable course={course} session={session} members={data.members} now={now} onImport={()=>show("import")}/></>:
    page==="classes"?<ClassesView data={data} course={course} now={now} onSelect={c=>selectCourse(c)} onImport={()=>show("import")} onLive={c=>selectCourse(c,"live")} onOpen={()=>show("open")}/>:
    <HistoryView data={data} now={now} onSelect={s=>{navigate("live");void refresh(s.courseId,s.id,true);}} onEdit={openEdit} onDelete={openDelete}/>}
    </main></div>
    {(dialog==="create"||dialog==="import"||dialog==="open"||dialog==="edit")&&<CourseForm key={dialog==="edit"?"edit-"+(targetSession?.id||""):dialog} type={dialog} course={dialog==="edit"?targetCourse||course:course} session={dialog==="edit"?targetSession||undefined:undefined} rooms={data?.rooms||[]} now={now||Date.now()} submit={submit} onClose={()=>{setDialog(null);setTargetSession(null);}}/>}
    {dialog==="manual"&&<ManualEntry onRead={onRead} onClose={()=>setDialog(null)}/>}
    {dialog==="qr"&&data&&<SampleQr students={data.members} onClose={()=>setDialog(null)}/>}
    {dialog==="close"&&session&&course&&(()=>{
      const modalSync=closeSyncOverride??session.cameraSync;
      const needsForce=Boolean(session.roomId&&modalSync?.flagged);
      return <Modal title="Đóng buổi học?" subtitle={"Lớp "+course.code+" · "+date(session.starts)} onClose={()=>{if(!closing){setDialog(null);setCloseSyncOverride(null);}}}><div className="modal-body">
        <p>Đã ghi nhận <strong>{data?.members.filter(m=>m.scanned!==null).length}/{data?.members.length}</strong> sinh viên. Sau khi đóng, buổi học chỉ nhận các lượt camera đã quét trước giờ đóng và gửi bù trong vòng 24 giờ.</p>
        {session.roomId&&modalSync?.state==="clean"&&<div className="cache-modal-note clean"><CircleCheck size={17}/><span>Camera phòng <strong>{session.roomLabel}</strong> đã xác nhận bộ nhớ đệm sạch{modalSync.lastCleanAt!==null?" lúc "+time(modalSync.lastCleanAt):""}.</span></div>}
        {needsForce&&modalSync&&<div className={"cache-modal-note "+(modalSync.state==="review"?"danger":"warn")} role="alert"><AlertCircle size={17}/><div><strong>Cảnh báo bộ nhớ đệm camera chưa sạch</strong><p>{cacheWarningText(session.roomLabel,modalSync)} Nếu đóng ngay, buổi học sẽ được gắn cờ để theo dõi cho tới khi camera xác nhận đồng bộ sạch.</p></div></div>}
        {closeError&&<p className="form-error">{closeError}</p>}
      </div><div className="modal-footer"><button className="btn" disabled={closing} onClick={()=>{setDialog(null);setCloseSyncOverride(null);}}>Quay lại</button><button className="btn danger" disabled={closing} onClick={()=>void closeSession(needsForce)}><DoorClosed/>{closing?"Đang đóng…":needsForce?"Vẫn đóng & gắn cờ":"Đóng buổi học"}</button></div></Modal>;
    })()}
    {dialog==="delete"&&targetSession&&<Modal title="Xóa buổi học?" subtitle={[targetCourse?.code,date(targetSession.starts),time(targetSession.starts)].filter(Boolean).join(" · ")} onClose={()=>{if(!deleting){setDialog(null);setTargetSession(null);}}}><div className="modal-body"><p>Buổi học này và dữ liệu điểm danh của buổi (<strong>{targetSession.present}/{targetSession.size}</strong> sinh viên đã ghi nhận) sẽ bị xóa vĩnh viễn.</p>{deleteError&&<p className="form-error">{deleteError}</p>}</div><div className="modal-footer"><button className="btn" disabled={deleting} onClick={()=>{setDialog(null);setTargetSession(null);}}>Quay lại</button><button className="btn danger" disabled={deleting} onClick={deleteSession}><Trash2/>{deleting?"Đang xóa…":"Xóa buổi học"}</button></div></Modal>}
    {dialog==="help"&&<Modal title="Hướng dẫn điểm danh" onClose={()=>setDialog(null)}><div className="modal-body help-content"><div><BookOpen/><p><strong>Chuẩn bị lớp học</strong>Chọn “Tạo lớp học”, nhập mã học phần rồi tải Excel/CSV hoặc dán ba cột MSSV, họ tên và lớp sinh viên.</p></div><div><CalendarClock/><p><strong>Lên lịch phòng học & lặp hàng tuần</strong>Chọn phòng học dùng chung, giờ bắt đầu lớp, thời gian mở trước, mốc tính đi muộn, giờ tự đóng và số tuần lặp lại. Có thể chỉnh sửa hoặc xóa từng tuần nghỉ lễ ở mục Lịch buổi học.</p></div><div><Camera/><p><strong>Quét bằng webcam hoặc camera phòng</strong>Dùng webcam trực tiếp trên trình duyệt hoặc ghép camera phòng học một lần ở mục Camera phòng học; máy chủ sẽ tự khớp lượt quét theo phòng và khung giờ.</p></div><div><History/><p><strong>Lưu & xuất kết quả</strong>Giờ quét là lúc đọc được mã, giờ nhận do máy chủ ghi. Buổi học tự động đóng theo lịch hoặc khi bấm “Đóng buổi học”.</p></div></div><div className="modal-footer"><button className="btn primary" onClick={()=>setDialog(null)}>Đã hiểu</button></div></Modal>}
    {toast&&<div className="toast" role="status"><CircleCheck size={18}/>{toast}<button className="icon-btn" aria-label="Ẩn thông báo" onClick={()=>setToast("")}><X size={14}/></button></div>}
  </div>;
}
