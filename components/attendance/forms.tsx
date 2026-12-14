"use client";
import { useEffect,useRef,useState, type FormEvent } from "react";
import { AlertCircle, CalendarClock, Clock3, DoorOpen, Download, FileSpreadsheet, Plus, QrCode, Repeat, Upload, UsersRound } from "lucide-react";
import { Modal } from "./ui";
import { script,qrImage,downloadCsv } from "../../lib/browser-tools";
import { date,formTime,fromForm,isCameraOnline,time } from "../../lib/clock";
import { validateRoster,rowsToRoster,splitTable } from "../../lib/roster";
import type { Course,RoomSummary,Session,SessionHours,Student } from "../../lib/attendance-types";

export type FormAction = (body:Record<string,unknown>)=>Promise<void>;
type ScheduleDraft = {
  roomId: string;
  classStart: string;
  openBefore: string;
  lateAfter: string;
  autoClose: boolean;
  duration: string;
  repeatWeeks: string;
};
const MINUTE = 60000;
const WEEK = 7 * 24 * 60 * MINUTE;

function FormError({error}:{error:string}) { return error?<div className="form-error" role="alert"><AlertCircle size={17}/>{error}</div>:null; }
function Footer({busy,onClose,action}:{busy:boolean;onClose:()=>void;action:string}) { return <div className="modal-footer"><button className="btn" type="button" disabled={busy} onClick={onClose}>Hủy</button><button type="submit" className="btn primary" disabled={busy}>{busy?"Đang lưu…":action}</button></div>; }

function RosterEditor({onChange}:{onChange:(rows:Student[],error:string)=>void}) {
  const [text,setText]=useState(""),[mode,setMode]=useState<"paste"|"single">("paste");
  const [single,setSingle]=useState({mssv:"",name:"",group:""}),[feedback,setFeedback]=useState(""),[rows,setRows]=useState<Student[]>([]);
  const [loading,setLoading]=useState(false);const file=useRef<HTMLInputElement>(null);
  function update(s:string) {
    setText(s);
    try {const result=rowsToRoster(splitTable(s));setRows(result);setFeedback("");onChange(result,"");}
    catch(e){const msg=(e as Error).message;setRows([]);setFeedback(msg);onChange([],msg);}
  }
  function toText(list:Student[]){return list.map(r=>[r.mssv,r.name,r.group].join("\t")).join("\n");}
  function editSingle(next:Student) {
    setSingle(next);setFeedback("");
    onChange(rows,Object.values(next).some(v=>v.trim())?"Bấm Thêm vào danh sách để lưu sinh viên vừa nhập.":"");
  }
  function add() {
    try {const validated=validateRoster([...rows,single]);update(toText(validated));setSingle({mssv:"",name:"",group:""});}
    catch(e){setFeedback((e as Error).message);}
  }
  async function load(f?:File) {
    if(!f)return;
    setLoading(true);onChange([],"Đang đọc tệp danh sách.");
    try{
      if(f.size>5*1024*1024)throw new Error("Chọn tệp danh sách nhỏ hơn 5 MB.");
      let parsed:Student[];
      if(/\.xlsx$/i.test(f.name)){await script("/vendor/read-excel-file.min.js");parsed=rowsToRoster(await window.readXlsxFile!(f));}
      else if(/\.(csv|tsv|txt)$/i.test(f.name))parsed=rowsToRoster(splitTable(await f.text()));
      else throw new Error("Chọn tệp Excel .xlsx, CSV hoặc TSV.");
      if(!parsed.length)throw new Error("Tệp chưa có sinh viên.");
      update(toText(parsed));setMode("paste");
    }catch(e){const msg=(e as Error).message;setFeedback(msg);onChange([],msg);}
    finally{setLoading(false);if(file.current)file.current.value="";}
  }
  return <div className="roster-editor"><div className="editor-tools"><button type="button" className="btn compact" onClick={()=>file.current?.click()} disabled={loading}><Upload/>{loading?"Đang đọc…":"Nhập Excel / CSV"}</button><button type="button" className="text-btn" onClick={()=>downloadCsv([["MSSV","Họ tên","Lớp sinh viên"],["20260001","Nguyễn Minh Anh","ET1"],["20260002","Trần Gia Bảo","ET1"]],"danh-sach-mau.csv")}><Download size={14}/>Tải tệp mẫu CSV</button><input ref={file} type="file" className="sr-only" aria-label="Chọn tệp danh sách" accept=".xlsx,.csv,.tsv,.txt" onChange={e=>void load(e.target.files?.[0])}/></div>
  <div className="editor-tabs"><button type="button" className={mode==="paste"?"active":""} onClick={()=>{setMode("paste");setSingle({mssv:"",name:"",group:""});update(text);}}>Dán bảng từ Excel</button><button type="button" className={mode==="single"?"active":""} onClick={()=>setMode("single")}>Thêm từng người</button></div>
  {mode==="paste"?<label className="field"><span className="field-hint">Ba cột theo thứ tự MSSV, Họ tên, Lớp sinh viên.</span><textarea aria-label="Danh sách sinh viên" rows={4} value={text} onChange={e=>update(e.target.value)} placeholder={"20260001\tNguyễn Minh Anh\tET1\n20260002\tTrần Gia Bảo\tET1"} spellCheck={false}/></label>:<div className="single-row">
    <label className="field">MSSV<input value={single.mssv} onChange={e=>editSingle({...single,mssv:e.target.value})} placeholder="20260001"/></label><label className="field">Họ tên<input value={single.name} onChange={e=>editSingle({...single,name:e.target.value})} placeholder="Nguyễn Minh Anh"/></label><label className="field">Lớp sinh viên<input value={single.group} onChange={e=>editSingle({...single,group:e.target.value})} placeholder="ET1"/></label><button type="button" className="btn compact" onClick={add}><Plus/>Thêm vào danh sách</button></div>}
  <FormError error={feedback}/><div className="editor-count"><UsersRound size={15}/>{rows.length} sinh viên trong danh sách nhập</div></div>;
}

function initialDraft(now:number,session?:Session):ScheduleDraft {
  if(session) {
    const lateDiff=Math.max(0,Math.round((session.late-session.starts)/MINUTE));
    const closeDiff=session.closesAt!==null?Math.max(15,Math.round((session.closesAt-session.starts)/MINUTE)):120;
    return {
      roomId: session.roomId||"",
      classStart: formTime(session.starts),
      openBefore: "0",
      lateAfter: String(lateDiff),
      autoClose: session.closesAt!==null,
      duration: String(closeDiff),
      repeatWeeks: "1",
    };
  }
  return {
    roomId: "",
    classStart: formTime(now),
    openBefore: "15",
    lateAfter: "15",
    autoClose: true,
    duration: "120",
    repeatWeeks: "1",
  };
}

type ScheduleCalc = {
  error?: string;
  hours?: SessionHours;
  classStartMs?: number;
  starts?: number;
  late?: number;
  closesAt?: number | null;
  repeatWeeks?: number;
};

function computeSchedule(draft:ScheduleDraft,allowRepeat:boolean,isEdit:boolean):ScheduleCalc {
  const classStartMs=fromForm(draft.classStart);
  const openBefore=Number(draft.openBefore);
  const lateAfter=Number(draft.lateAfter);
  const duration=Number(draft.duration);
  const repeatWeeks=allowRepeat?Number(draft.repeatWeeks):1;
  const maxLate=isEdit?720:240;
  if(!Number.isFinite(classStartMs)) return {error:"Chọn ngày và giờ bắt đầu lớp học."};
  if(!Number.isFinite(openBefore)||openBefore<0||openBefore>180) return {error:"Thời gian mở trước cần từ 0 đến 180 phút."};
  if(!Number.isFinite(lateAfter)||lateAfter<0||lateAfter>maxLate) return {error:"Mốc tính đi muộn cần từ 0 đến "+maxLate+" phút."};
  if(draft.autoClose&&(!Number.isFinite(duration)||duration<15||duration>720)) return {error:"Thời gian tự động đóng cần từ 15 đến 720 phút."};
  if(allowRepeat&&(!Number.isInteger(repeatWeeks)||repeatWeeks<1||repeatWeeks>20)) return {error:"Số tuần lặp lại cần là số nguyên từ 1 đến 20."};
  if(allowRepeat&&repeatWeeks>1&&!draft.autoClose) return {error:"Cần bật Tự động đóng buổi khi lặp lại hàng tuần."};
  const starts=Math.round(classStartMs-openBefore*MINUTE);
  const late=Math.round(classStartMs+lateAfter*MINUTE);
  const closesAt=draft.autoClose?Math.round(classStartMs+duration*MINUTE):null;
  if(late<starts) return {error:"Mốc tính đi muộn không thể sớm hơn giờ mở điểm danh."};
  if(closesAt!==null&&(closesAt<=starts||closesAt<late)) return {error:"Giờ tự động đóng phải sau giờ mở và không sớm hơn mốc đi muộn."};
  const hours:SessionHours={starts,late,closesAt,roomId:draft.roomId||null,...(allowRepeat?{repeatWeeks}:{})};
  return {hours,classStartMs,starts,late,closesAt,repeatWeeks};
}

function fmtMoment(ms:number,baseDate:string) {
  const d=date(ms);
  return d===baseDate?time(ms):time(ms)+" ("+d+")";
}

function ScheduleFields({draft,set,rooms,now,showRepeat,isEdit}:{draft:ScheduleDraft;set:(v:ScheduleDraft)=>void;rooms:RoomSummary[];now:number;showRepeat:boolean;isEdit:boolean}) {
  const calc=computeSchedule(draft,showRepeat,isEdit);
  const baseDate=calc.classStartMs&&Number.isFinite(calc.classStartMs)?date(calc.classStartMs):"";
  const repeatCount=Number(draft.repeatWeeks);
  const lastWeekMs=calc.classStartMs&&Number.isInteger(repeatCount)&&repeatCount>1&&repeatCount<=20
    ?calc.classStartMs+(repeatCount-1)*WEEK
    :null;
  return <div className="schedule-box">
    <div className="field-grid">
      <label className="field">Phòng học
        <select value={draft.roomId} onChange={e=>set({...draft,roomId:e.target.value})}>
          <option value="">Không gắn phòng (chỉ webcam)</option>
          {rooms.map(r=><option key={r.id} value={r.id}>{r.label}{r.issuedAt===null?" · Chưa ghép camera":(now>0?isCameraOnline(r,now):r.online)?" · Camera Online":" · Camera Offline"}</option>)}
        </select>
      </label>
      <label className="field">{isEdit?"Mốc giờ lớp (GMT+7)":"Giờ bắt đầu lớp (GMT+7)"}
        <input type="datetime-local" required value={draft.classStart} onChange={e=>set({...draft,classStart:e.target.value})}/>
      </label>
    </div>
    <div className="schedule-grid-3">
      <label className="field">Mở trước (phút)
        <input type="number" required min={0} max={180} step={1} value={draft.openBefore} onChange={e=>set({...draft,openBefore:e.target.value})}/>
      </label>
      <label className="field">Đi muộn sau (phút)
        <input type="number" required min={0} max={isEdit?720:240} step={1} value={draft.lateAfter} onChange={e=>set({...draft,lateAfter:e.target.value})}/>
      </label>
      <div className="field">Tự động đóng sau (phút)
        <input type="number" required={draft.autoClose} disabled={!draft.autoClose} min={15} max={720} step={1} value={draft.duration} onChange={e=>set({...draft,duration:e.target.value})}/>
        <label className="inline-check"><input type="checkbox" checked={draft.autoClose} onChange={e=>set({...draft,autoClose:e.target.checked})}/>Tự động đóng buổi</label>
      </div>
    </div>
    {calc.starts!==undefined&&calc.late!==undefined&&calc.classStartMs!==undefined&&<div className="schedule-preview" role="status">
      <Clock3 size={15}/>
      <span>Mở điểm danh <strong>{fmtMoment(calc.starts,baseDate)}</strong> → Vào lớp <strong>{fmtMoment(calc.classStartMs,baseDate)}</strong> → Tính muộn <strong>{fmtMoment(calc.late,baseDate)}</strong> → {calc.closesAt!=null?<>Đóng <strong>{fmtMoment(calc.closesAt,baseDate)}</strong></>:<strong>Đóng thủ công</strong>}</span>
    </div>}
    {showRepeat&&<div className="schedule-repeat">
      <label className="field"><span className="field-inline-label"><Repeat size={14}/>Lặp lại hàng tuần</span>
        <input type="number" required min={1} max={20} step={1} value={draft.repeatWeeks} onChange={e=>set({...draft,repeatWeeks:e.target.value})}/>
      </label>
      <p className="repeat-hint">{lastWeekMs?<>Tạo <strong>{repeatCount} buổi</strong> mỗi tuần cùng khung giờ, buổi cuối ngày <strong>{date(lastWeekMs)}</strong>.</>:"Nhập 1 cho buổi đơn lẻ, hoặc 2–20 tuần để lên lịch cả học kỳ."}</p>
    </div>}
    <p className="field-hint"><DoorOpen size={13}/> Giờ Việt Nam (GMT+7). Sinh viên quét từ mốc “Tính muộn” trở đi sẽ được ghi nhận là đi muộn.</p>
  </div>;
}

export function CourseForm({type,course,session,rooms,now,submit,onClose}:{type:"create"|"edit_course"|"import"|"open"|"edit";course?:Course;session?:Session;rooms:RoomSummary[];now:number;submit:FormAction;onClose:()=>void}) {
  const [code,setCode]=useState(()=>type==="edit_course"?course?.code||"":""),[title,setTitle]=useState(()=>type==="edit_course"?course?.title||"":""),[startSession,setStartSession]=useState(true);
  const [draft,setDraft]=useState<ScheduleDraft>(()=>initialDraft(now,type==="edit"?session:undefined));
  const [students,setStudents]=useState<Student[]>([]),[rosterError,setRosterError]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  function close(){if(!busy)onClose();}
  const showSchedule=type==="open"||type==="edit"||(type==="create"&&startSession);
  const showRepeat=type==="create"||type==="open";
  const parsedRepeat=Number(draft.repeatWeeks);

  async function save(e:FormEvent) {
    e.preventDefault();if(busy)return;setError("");
    try {
      if((type==="create"||type==="import")&&rosterError)throw new Error(rosterError);
      if(type==="import"&&!students.length)throw new Error("Nhập ít nhất một sinh viên vào danh sách.");
      let times:SessionHours|null=null;
      if(showSchedule){
        const computed=computeSchedule(draft,showRepeat,type==="edit");
        if(computed.error||!computed.hours)throw new Error(computed.error||"Kiểm tra lại khung giờ buổi học.");
        times=computed.hours;
      }
      setBusy(true);
      if(type==="edit_course"){
        if(!course)throw new Error("Không tìm thấy lớp học để chỉnh sửa.");
        await submit({action:"update_course",courseId:course.id,code,title});
      }else if(type==="edit"){
        if(!session)throw new Error("Không tìm thấy buổi học để chỉnh sửa.");
        await submit({action:"update_session",sessionId:session.id,hours:{starts:times!.starts,late:times!.late,closesAt:times!.closesAt??null,roomId:times!.roomId??null}});
      }else if(type==="open"){
        await submit({action:"open",courseId:course?.id,hours:times});
      }else if(type==="import"){
        await submit({action:"import",courseId:course?.id,students});
      }else{
        await submit({action:"create",code,title,students,hours:times});
      }
    } catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }

  const heading=type==="create"?"Tạo lớp học":type==="edit_course"?"Sửa thông tin lớp học":type==="import"?"Nhập danh sách sinh viên":type==="edit"?"Chỉnh sửa buổi học":"Lên lịch buổi điểm danh";
  const sub=type==="create"?"Thiết lập lớp học phần, danh sách sinh viên và lịch điểm danh.":type==="edit_course"?course?.code:type==="edit"?[course?.code,session?date(session.starts):""].filter(Boolean).join(" · "):[course?.code,course?.title].filter(Boolean).join(" · ");
  const actionLabel=type==="create"?"Tạo lớp học":type==="edit_course"?"Lưu thay đổi":type==="import"?"Lưu danh sách":type==="edit"?"Lưu thay đổi":Number.isInteger(parsedRepeat)&&parsedRepeat>1?"Lên lịch "+parsedRepeat+" buổi":"Tạo buổi điểm danh";

  return <Modal wide={type!=="edit_course"} title={heading} subtitle={sub} onClose={close}>
  <form onSubmit={save}><div className="modal-body">
    {(type==="create"||type==="edit_course")&&<div className="field-grid code-grid"><label className="field">Mã lớp học<input required maxLength={32} autoFocus placeholder="VD: IT3080" value={code} onChange={e=>setCode(e.target.value)}/></label><label className="field">Tên lớp <span className="optional">(tùy chọn)</span><input maxLength={120} placeholder="VD: Mạng máy tính" value={title} onChange={e=>setTitle(e.target.value)}/></label></div>}
    {(type==="create"||type==="import")&&<div className="form-section">{type==="create"&&<h3><FileSpreadsheet size={17}/>Danh sách sinh viên</h3>}{type==="import"&&<p className="field-hint">MSSV đã có sẽ được giữ nguyên. Sinh viên mới sẽ được thêm vào các buổi đang mở hoặc sắp diễn ra.</p>}
    <RosterEditor onChange={(r,err)=>{setStudents(r);setRosterError(err);setError("");}}/></div>}
    {type==="create"&&<label className="check-line"><input type="checkbox" checked={startSession} onChange={e=>setStartSession(e.target.checked)}/><CalendarClock size={17}/>Lên lịch buổi điểm danh đầu tiên</label>}
    {showSchedule&&<ScheduleFields draft={draft} set={setDraft} rooms={rooms} now={now} showRepeat={showRepeat} isEdit={type==="edit"}/>}
    <FormError error={error}/></div><Footer busy={busy} onClose={close} action={actionLabel}/></form></Modal>;
}

export function StudentQrModal({student,onClose}:{student:Student;onClose:()=>void}) {
  const [img,setImg]=useState(""),[error,setError]=useState("");
  useEffect(()=>{let current=true;setImg("");setError("");qrImage(student.mssv).then(url=>{if(current)setImg(url);}).catch(e=>{if(current)setError(e.message);});return()=>{current=false;};},[student.mssv]);
  return <Modal title="Mã QR điểm danh sinh viên" subtitle={[student.name,student.mssv,student.group].join(" · ")} onClose={onClose}>
    <div className="modal-body">
      <div className="sample-qr">{img?<img src={img} alt={"QR chứa MSSV "+student.mssv}/>:<QrCode size={70}/>}</div>
      <p className="qr-id">MSSV <strong>{student.mssv}</strong></p>
      <FormError error={error}/>
    </div>
    <div className="modal-footer"><button className="btn" onClick={onClose}>Đóng</button>{img&&<a href={img} className="btn primary" download={"QR-"+student.mssv+".png"}><Download/>Tải ảnh QR</a>}</div>
  </Modal>;
}

export function ManualEntry({onRead,onClose}:{onRead:(raw:string)=>Promise<void>;onClose:()=>void}) {
  const [value,setValue]=useState(""),[busy,setBusy]=useState(false);
  return <Modal title="Nhập mã điểm danh" subtitle="Nhập MSSV hoặc dán nội dung đọc được từ mã QR." onClose={()=>{if(!busy)onClose();}}><form onSubmit={async e=>{e.preventDefault();if(!value.trim()||busy)return;setBusy(true);try{await onRead(value.trim());onClose();}finally{setBusy(false);}}}><div className="modal-body"><label className="field">MSSV hoặc nội dung QR<input required autoFocus placeholder="VD: 20260001" maxLength={4096} value={value} onChange={e=>setValue(e.target.value)}/></label></div><Footer busy={busy} action="Ghi nhận điểm danh" onClose={onClose}/></form></Modal>;
}
