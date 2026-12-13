"use client";
import { useEffect,useRef,useState, type FormEvent } from "react";
import { AlertCircle, CalendarClock, Download, FileSpreadsheet, Plus, QrCode, Upload, UsersRound } from "lucide-react";
import { Modal } from "./ui";
import { script,qrImage,downloadCsv } from "../../lib/browser-tools";
import { formTime,fromForm } from "../../lib/clock";
import { validateRoster,rowsToRoster,splitTable } from "../../lib/roster";
import type { Course,Student,SessionHours } from "../../lib/attendance-types";

export type FormAction = (body:Record<string,unknown>)=>Promise<void>;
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
  return <div className="roster-editor"><div className="editor-tools"><button type="button" className="btn compact" onClick={()=>file.current?.click()} disabled={loading}><Upload/>{loading?"Đang đọc…":"Nhập Excel / CSV"}</button><button type="button" className="text-btn" onClick={()=>downloadCsv([["MSSV","Họ tên","Lớp sinh viên"],["20260001","Nguyễn Minh Anh","ET1"],["20260002","Trần Gia Bảo","ET1"]],"danh-sach-mau.csv")}><Download size={14}/>Tệp mẫu</button><input ref={file} type="file" className="sr-only" aria-label="Chọn tệp danh sách" accept=".xlsx,.csv,.tsv,.txt" onChange={e=>void load(e.target.files?.[0])}/></div>
  <div className="editor-tabs"><button type="button" className={mode==="paste"?"active":""} onClick={()=>{setMode("paste");setSingle({mssv:"",name:"",group:""});update(text);}}>Dán bảng từ Excel</button><button type="button" className={mode==="single"?"active":""} onClick={()=>setMode("single")}>Thêm từng người</button></div>
  {mode==="paste"?<label className="field"><span className="field-hint">Ba cột theo thứ tự MSSV, Họ tên, Lớp sinh viên.</span><textarea aria-label="Danh sách sinh viên" rows={4} value={text} onChange={e=>update(e.target.value)} placeholder={"20260001\tNguyễn Minh Anh\tET1\n20260002\tTrần Gia Bảo\tET1"} spellCheck={false}/></label>:<div className="single-row">
    <label className="field">MSSV<input value={single.mssv} onChange={e=>editSingle({...single,mssv:e.target.value})} placeholder="20260001"/></label><label className="field">Họ tên<input value={single.name} onChange={e=>editSingle({...single,name:e.target.value})} placeholder="Nguyễn Minh Anh"/></label><label className="field">Lớp sinh viên<input value={single.group} onChange={e=>editSingle({...single,group:e.target.value})} placeholder="ET1"/></label><button type="button" className="btn compact" onClick={add}><Plus/>Thêm vào danh sách</button></div>}
  <FormError error={feedback}/><div className="editor-count"><UsersRound size={15}/>{rows.length} sinh viên trong danh sách nhập</div></div>;
}

function Hours({values,set}:{values:{start:string;late:string};set:(v:{start:string;late:string})=>void}) {
  return <div className="time-fields"><div className="field-grid"><label className="field">Thời gian mở buổi<input type="datetime-local" required value={values.start} onChange={e=>set({...values,start:e.target.value})}/></label><label className="field">Tính đi muộn từ<input type="datetime-local" required min={values.start} value={values.late} onChange={e=>set({...values,late:e.target.value})}/></label></div>
    <p className="field-hint">Giờ Việt Nam (GMT+7). Quét đúng mốc “Tính đi muộn từ” được ghi là đi muộn.</p></div>;
}
export function CourseForm({type,course,now,submit,onClose}:{type:"create"|"import"|"open";course?:Course;now:number;submit:FormAction;onClose:()=>void}) {
  const [code,setCode]=useState(""),[title,setTitle]=useState(""),[startSession,setStartSession]=useState(true);
  const [hours,setHours]=useState({start:formTime(now),late:formTime(now+15*60000)});
  const [students,setStudents]=useState<Student[]>([]),[rosterError,setRosterError]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  function close(){if(!busy)onClose();}
  async function save(e:FormEvent) {
    e.preventDefault();if(busy)return;setError("");
    try {
      if(type!=="open"&&rosterError)throw new Error(rosterError);
      if(type==="import"&&!students.length)throw new Error("Nhập ít nhất một sinh viên vào danh sách.");
      let times:SessionHours|null=null;
      if(type==="open"||(type==="create"&&startSession)){times={starts:fromForm(hours.start),late:fromForm(hours.late)};if(!Number.isFinite(times.starts)||!Number.isFinite(times.late)||times.late<times.starts)throw new Error("Kiểm tra giờ mở buổi và mốc tính đi muộn.");}
      setBusy(true);await submit({action:type,courseId:course?.id,code,title,students,hours:times});
    } catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <Modal wide={type!=="open"} title={type==="create"?"Tạo lớp học":type==="import"?"Nhập danh sách sinh viên":"Mở buổi điểm danh"} subtitle={type==="create"?"Thiết lập lớp và buổi điểm danh đầu tiên.": [course?.code,course?.title].filter(Boolean).join(" · ")} onClose={close}>
  <form onSubmit={save}><div className="modal-body">
    {type==="create"&&<div className="field-grid code-grid"><label className="field">Mã lớp học<input required maxLength={32} autoFocus placeholder="VD: MI1041" value={code} onChange={e=>setCode(e.target.value)}/></label><label className="field">Tên lớp <span className="optional">(tùy chọn)</span><input maxLength={120} placeholder="Tên học phần" value={title} onChange={e=>setTitle(e.target.value)}/></label></div>}
    {type!=="open"&&<div className="form-section">{type==="create"&&<h3><FileSpreadsheet size={17}/>Danh sách sinh viên</h3>}{type==="import"&&<p className="field-hint">MSSV đã có sẽ được giữ nguyên. Sinh viên mới sẽ được thêm vào buổi đang mở hoặc đang chờ.</p>}
    <RosterEditor onChange={(r,err)=>{setStudents(r);setRosterError(err);setError("");}}/></div>}
    {type==="create"&&<label className="check-line"><input type="checkbox" checked={startSession} onChange={e=>setStartSession(e.target.checked)}/><CalendarClock size={17}/>Tạo buổi điểm danh đầu tiên</label>}
    {(type==="open"||(type==="create"&&startSession))&&<Hours values={hours} set={setHours}/>}
    <FormError error={error}/></div><Footer busy={busy} onClose={close} action={type==="create"?"Tạo lớp học":type==="import"?"Lưu danh sách":"Tạo buổi điểm danh"}/></form></Modal>;
}
export function SampleQr({students,onClose}:{students:Student[];onClose:()=>void}) {
  const [selected,setSelected]=useState(students[0]?.mssv||""),[img,setImg]=useState(""),[error,setError]=useState("");
  useEffect(()=>{let current=true;setImg("");setError("");if(selected)qrImage(selected).then(url=>{if(current)setImg(url);}).catch(e=>{if(current)setError(e.message);});return()=>{current=false;};},[selected]);
  return <Modal title="QR quét thử" subtitle="Mở ảnh QR trên điện thoại rồi đưa trước webcam." onClose={onClose}><div className="modal-body"><label className="field">Sinh viên<select value={selected} onChange={e=>setSelected(e.target.value)}>{students.map(s=><option key={s.mssv} value={s.mssv}>{s.name} · {s.mssv}</option>)}</select></label><div className="sample-qr">{img?<img src={img} alt={"QR chứa MSSV "+selected}/>:<QrCode size={70}/>}</div><p className="qr-id">MSSV <strong>{selected}</strong></p><FormError error={error}/></div><div className="modal-footer"><button className="btn" onClick={onClose}>Đóng</button>{img&&<a href={img} className="btn primary" download={"QR-"+selected+".png"}><Download/>Tải ảnh QR</a>}</div></Modal>;
}
export function ManualEntry({onRead,onClose}:{onRead:(raw:string)=>Promise<void>;onClose:()=>void}) {
  const [value,setValue]=useState(""),[busy,setBusy]=useState(false);
  return <Modal title="Nhập mã điểm danh" subtitle="Dùng MSSV hoặc dán nội dung đọc được từ mã QR." onClose={()=>{if(!busy)onClose();}}><form onSubmit={async e=>{e.preventDefault();if(!value.trim()||busy)return;setBusy(true);try{await onRead(value.trim());onClose();}finally{setBusy(false);}}}><div className="modal-body"><label className="field">MSSV hoặc nội dung QR<input required autoFocus placeholder="VD: 20260001" maxLength={4096} value={value} onChange={e=>setValue(e.target.value)}/></label></div><Footer busy={busy} action="Ghi nhận điểm danh" onClose={onClose}/></form></Modal>;
}
