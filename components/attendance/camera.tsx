"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Keyboard, ShieldCheck, ScanLine, Video, VideoOff, QrCode, AlertCircle, ExternalLink } from "lucide-react";
import { script } from "../../lib/browser-tools";

type Props={enabled:boolean;sessionId:string|null;onRead:(s:string)=>Promise<void>;manual:()=>void};
export default function CameraPanel({enabled,sessionId,onRead,manual}:Props) {
  const video=useRef<HTMLVideoElement>(null), stream=useRef<MediaStream|null>(null);
  const epoch=useRef(0), loop=useRef<ReturnType<typeof setTimeout>|null>(null);
  const read=useRef(onRead);read.current=onRead;
  const [mode,setMode]=useState<"off"|"starting"|"on">("off"),[error,setError]=useState("");
  const [embedded,setEmbedded]=useState(false);
  const stop=useCallback(()=>{epoch.current++;if(loop.current)clearTimeout(loop.current);
    stream.current?.getTracks().forEach(t=>t.stop()); stream.current=null;
    if(video.current)video.current.srcObject=null;setMode("off");},[]);
  useEffect(()=>{setEmbedded(window.self!==window.top);const hide=()=>{if(document.hidden)stop();};document.addEventListener("visibilitychange",hide);
    return()=>{document.removeEventListener("visibilitychange",hide);stop();};},[stop]);
  useEffect(()=>{stop();setError("");},[sessionId,enabled,stop]);
  async function start() {
    if(!enabled || mode!=="off")return;
    const run=++epoch.current;setError("");setMode("starting");
    try {
      if(!navigator.mediaDevices?.getUserMedia)throw new Error("Trình duyệt chưa cho phép dùng webcam. Hãy mở trang riêng qua HTTPS.");
      const options:MediaStreamConstraints={video:{width:{ideal:1280},height:{ideal:720}},audio:false};
      const media=await navigator.mediaDevices.getUserMedia(options);
      if(epoch.current!==run){media.getTracks().forEach(t=>t.stop());return;}
      stream.current=media;
      media.getVideoTracks()[0]?.addEventListener("ended",()=>{if(epoch.current===run){stop();setError("Webcam đã ngắt kết nối.");}},{once:true});
      await script("/vendor/jsQR.js"); if(epoch.current!==run)return;
      const el=video.current!;el.srcObject=media;await el.play();if(epoch.current!==run)return;
      setMode("on");
      const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});
      if(!ctx)throw new Error("Trình duyệt không hỗ trợ đọc khung hình webcam.");
      let last="",lastSeen=0;const sent=new Map<string,number>();
      async function frame() {
        if(epoch.current!==run || !ctx)return;
        try {
          if(el.readyState>=2 && el.videoWidth>0){
            const factor=Math.min(1,900/el.videoWidth);const w=Math.round(el.videoWidth*factor),h=Math.round(el.videoHeight*factor);
            if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
            ctx.drawImage(el,0,0,w,h);
            const qr=window.jsQR!(ctx.getImageData(0,0,w,h).data,w,h,{inversionAttempts:"attemptBoth"});
            const now=performance.now();
            if(qr?.data){const prev=sent.get(qr.data);const shouldSend=qr.data!==last&&(prev===undefined||now-prev>8000);last=qr.data;lastSeen=now;
               if(shouldSend){if(sent.size>=512){for(const [k,t] of sent)if(now-t>8000)sent.delete(k);if(sent.size>=512)sent.clear();}sent.set(qr.data,now);await read.current(qr.data);}}
            else if(now-lastSeen>900)last="";
          }
        } catch {if(epoch.current===run){stop();setError("Không thể đọc khung hình. Hãy bật lại webcam.");}return;}
        if(epoch.current===run)loop.current=setTimeout(frame,160);
      }
      void frame();
    } catch(e) {
      if(epoch.current!==run)return;stop();
      const err=e as Error;
      setError(err.name==="NotAllowedError"?"Webcam chưa được cấp quyền. Cho phép camera trong trình duyệt rồi bật lại.":err.name==="NotFoundError"?"Không tìm thấy webcam. Kết nối camera hoặc dùng nút nhập mã.":err.name==="NotReadableError"?"Webcam đang được ứng dụng khác sử dụng. Hãy đóng ứng dụng đó rồi thử lại.":err.message||"Không mở được webcam.");
    }
  }
  return <section className="panel scanner"><div className="panel-head"><h2><ScanLine/>Máy quét QR</h2><span className={"cam-state "+(mode==="on"?"online":"")}><i className="status-dot"/>{mode==="on"?"Đang quét":mode==="starting"?"Đang mở":"Camera tắt"}</span></div>
    <div className={"viewfinder "+(mode==="on"?"streaming":"")}><video autoPlay muted playsInline ref={video} aria-label="Hình ảnh trực tiếp từ webcam"/>
      <div className="view-grid"/><div className="screen-label"><Video size={14}/> WEBCAM</div>
      <div className="reticle"><i/><i/><i/><i/>{mode!=="on"&&<QrCode className="ghost-code" strokeWidth={1.5}/>}<div className="scan-beam"/></div>
      <span className="screen-instruction">{mode==="on"?"Giữ mã QR giữa khung quét":"Đưa mã QR sinh viên vào khung quét"}</span></div>
    <div className="scanner-controls"><button className="btn primary" onClick={mode==="off"?start:stop} disabled={!enabled||mode==="starting"}>{mode==="on"?<VideoOff/>:<Camera/>}{mode==="on"?"Tắt webcam":mode==="starting"?"Đang mở…":"Bật webcam"}</button><button className="btn" onClick={manual} disabled={!enabled}><Keyboard/>Nhập mã</button></div>
    {error&&<div className="inline-error" role="alert"><AlertCircle size={17}/><div>{error}{embedded&&<a href={typeof window!=="undefined"?window.location.href:"/"} target="_blank" rel="noreferrer">Mở trang riêng <ExternalLink size={13}/></a>}</div></div>}
    <div className="scanner-foot"><span><ShieldCheck size={14}/>Hình ảnh xử lý cục bộ trên thiết bị</span></div>
  </section>;
}
