"use client";
import { useCallback,useEffect,useRef,useState, type FormEvent } from "react";
import { AlertCircle, BookOpenText, Code2, Eye, EyeOff, LoaderCircle, ScanQrCode } from "lucide-react";
import { api } from "../../lib/browser-tools";
import type { UserRole } from "../../lib/attendance-types";
import Dashboard from "./dashboard";
import { ThemeToggle } from "./ui";

type User={username:string; role:UserRole};
type AccountStatus={user:User|null;previous:boolean};
type Props={legacyUrl?:string;sourceUrl?:string};
export default function Portal({legacyUrl,sourceUrl}:Props){
  const [user,setUser]=useState<User|null>(null),[loading,setLoading]=useState(true),[previous,setPrevious]=useState(false);
  const [mode,setMode]=useState<"login"|"register">("login"),[username,setUsername]=useState(""),[password,setPassword]=useState(""),[repeat,setRepeat]=useState("");
  const [visible,setVisible]=useState(false),[keep,setKeep]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[connection,setConnection]=useState("");
  const channel=useRef<BroadcastChannel|null>(null),revision=useRef(0);
  const sync=useCallback(async()=>{
    const r=++revision.current;
    try{const status=await api<AccountStatus>("/api/account");if(r!==revision.current)return;setUser(status.user);setPrevious(status.previous);setConnection("");}
    catch(e){if(r===revision.current)setConnection((e as Error).message);}
    finally{if(r===revision.current)setLoading(false);}
  },[]);
  useEffect(()=>{void sync();const onFocus=()=>void sync();window.addEventListener("focus",onFocus);
    if("BroadcastChannel" in window){channel.current=new BroadcastChannel("lopqr-login");channel.current.onmessage=onFocus;}
    return ()=>{window.removeEventListener("focus",onFocus);channel.current?.close();};},[sync]);
  function switchTo(next:"login"|"register"){setMode(next);setPassword("");setRepeat("");setError("");setVisible(false);}
  async function authenticate(action:"login"|"register"|"previous"){
    if(busy)return;setError("");
    if(action==="register" && password!==repeat){setError("Hai lần nhập mật khẩu chưa khớp.");return;}
    setBusy(true);
    try{const result=await api<{user:User}>("/api/account",{action,username,password,keepClasses:action==="register"&&previous&&keep});
      revision.current++;setUser(result.user);setPassword("");setRepeat("");setVisible(false);setConnection("");channel.current?.postMessage("changed");}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function logout(){
    try{await api("/api/account",{action:"logout"});revision.current++;setUser(null);setPrevious(false);setError("");setMode("login");channel.current?.postMessage("changed");void sync();}
    catch(e){setConnection((e as Error).message);}
  }
  function submit(e:FormEvent){e.preventDefault();void authenticate(mode);}
  if(user)return <>{connection&&<div className="account-network" role="alert">{connection}<button className="text-btn" onClick={()=>void sync()}>Thử lại</button></div>}<Dashboard key={user.username+":"+user.role} username={user.username} role={user.role} onLogout={logout} onExpired={sync} sourceUrl={sourceUrl}/></>;
  return <main className="auth-shell"><ThemeToggle className="floating"/><div className="auth-wrap"><div className="auth-brand"><span className="brand-icon"><ScanQrCode size={26}/></span><span>Lớp<span className="brand-accent">QR</span></span></div>
    <section className="auth-card"><div className="auth-art" aria-hidden="true"><div className="auth-grid"/><div className="auth-art-symbol"><BookOpenText size={42} strokeWidth={1.4}/></div></div>
    <div className="auth-content">{loading?<div className="auth-loading"><LoaderCircle size={19}/>Đang mở sổ điểm danh…</div>:<>
    <h1>{mode==="login"?"Đăng nhập giảng viên":"Tạo tài khoản mới"}</h1><p className="auth-sub">{mode==="login"?"Mở lớp học, lịch buổi học và sổ điểm danh của bạn.":"Mỗi tài khoản có danh sách lớp riêng và dùng chung phòng camera."}</p>
    <div className="auth-tabs"><button aria-pressed={mode==="login"} className={mode==="login"?"selected":""} onClick={()=>switchTo("login")}>Đăng nhập</button><button aria-pressed={mode==="register"} className={mode==="register"?"selected":""} onClick={()=>switchTo("register")}>Tạo tài khoản</button></div>
    <form onSubmit={submit}><label className="field">Tên đăng nhập<input required autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" minLength={3} maxLength={40} placeholder="VD: giangvien.et1" value={username} onChange={e=>setUsername(e.target.value)}/></label>
    <div className="auth-password"><label className="field">Mật khẩu<input type={visible?"text":"password"} required minLength={mode==="register"?12:1} maxLength={128} autoComplete={mode==="register"?"new-password":"current-password"} placeholder={mode==="register"?"Tối thiểu 12 ký tự":"Nhập mật khẩu"} value={password} onChange={e=>setPassword(e.target.value)}/></label><button tabIndex={0} type="button" className="icon-btn" aria-label={visible?"Ẩn mật khẩu":"Hiện mật khẩu"} onClick={()=>setVisible(!visible)}>{visible?<EyeOff size={17}/>:<Eye size={17}/>}</button></div>
    {mode==="register"&&<><label className="field">Nhập lại mật khẩu<input required type={visible?"text":"password"} autoComplete="new-password" minLength={12} maxLength={128} value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>{previous&&<label className="check-line"><input type="checkbox" checked={keep} onChange={e=>setKeep(e.target.checked)}/>Gắn tài khoản mới với sổ điểm danh hiện có của tôi</label>}</>}
    {error&&<div className="form-error" role="alert"><AlertCircle size={16}/>{error}</div>}
    <button className="btn primary auth-enter" disabled={busy} type="submit">{busy?"Đang xử lý…":mode==="register"?"Tạo tài khoản và vào lớp":"Đăng nhập"}</button></form>
    {previous?<button className="text-btn auth-legacy" onClick={()=>void authenticate("previous")} disabled={busy}>Mở sổ điểm danh từ phiên bản trước</button>:legacyUrl&&<a className="auth-legacy" href={legacyUrl} target="_top">Tìm lại lớp đã tạo ở phiên bản trước</a>}
    </>}
    {connection&&<div className="form-error" role="alert">{connection} <button className="text-btn" onClick={()=>void sync()}>Thử lại</button></div>}</div></section>
    {sourceUrl&&<a href={sourceUrl} download className="auth-source"><Code2 size={16}/>Tải mã nguồn LớpQR · MIT</a>}
  </div></main>;
}
