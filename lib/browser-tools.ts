import type { Member } from "./attendance-types";
import { date,preciseTime } from "./clock";

type PixelData={data:string};
type Generator = { addData(s:string):void; make():void; getModuleCount():number; isDark(row:number,col:number):boolean };
declare global {
  interface Window {
    jsQR?:(data:Uint8ClampedArray,width:number,height:number,options?:{inversionAttempts:string})=>PixelData|null;
    qrcode?:(n:number,level:string)=>Generator;
    readXlsxFile?:(f:File)=>Promise<unknown[][]>;
  }
}
const loading = new Map<string,Promise<void>>();
export function script(src:string) {
  if (!loading.has(src)) loading.set(src,new Promise<void>((resolve,reject)=>{
    const el=document.createElement("script"); el.src=src; el.async=true;
    el.onload=()=>resolve(); el.onerror=()=>{loading.delete(src);el.remove();reject(new Error("Không tải được công cụ. Kiểm tra kết nối và thử lại."));};
    document.head.appendChild(el);
  }));
  return loading.get(src)!;
}
export async function qrImage(id:string) {
  await script("/vendor/qrcode.js");
  const q=window.qrcode!(0,"M"); q.addData(id); q.make();
  const n=q.getModuleCount(),unit=12;
  const canvas=document.createElement("canvas"); canvas.width=canvas.height=(n+8)*unit;
  const ctx=canvas.getContext("2d")!; ctx.fillStyle="#ffffff"; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.fillStyle="#151528";
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(q.isDark(y,x))ctx.fillRect((x+4)*unit,(y+4)*unit,unit,unit);
  return canvas.toDataURL("image/png");
}
export class ApiError extends Error {
  constructor(message:string, public status:number,public detail:{kind?:string;member?:Member}={}) {super(message);}
}
export async function api<T>(url:string,body?:unknown):Promise<T> {
  let result:Response;
  try { result=await fetch(url,body===undefined?{cache:"no-store"}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store"}); }
  catch { throw new ApiError("Mất kết nối với máy chủ. Hãy kiểm tra mạng rồi thử lại.",0); }
  let data;
  try { data=await result.json(); } catch {throw new ApiError("Hãy mở lại trang trong trình duyệt để kết nối với máy chủ.",result.status);}
  if(!result.ok) {
    const detail=(data||{}) as {error?:string;kind?:string;member?:Member};
    throw new ApiError(detail.error||"Không xử lý được yêu cầu.",result.status,detail);
  }
  return data as T;
}
export function downloadCsv(rows:(string|number)[][],filename:string) {
  const cell=(v:string|number)=>{const s=String(v);const safe=/^[\s]*[=+@-]/.test(s)?"'"+s:s;return '"'+safe.replace(/"/g,'""')+'"';};
  const blob=new Blob(["\uFEFF"+rows.map(row=>row.map(cell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
export function exportSession(code:string,starts:number,closed:boolean,members:Member[]) {
  const stamp=(v:number|null)=>v==null?"":date(v)+" "+preciseTime(v);
  downloadCsv([["Mã lớp","Ngày mở buổi","MSSV","Họ tên","Lớp sinh viên","Trạng thái","Giờ quét (GMT+7)","Giờ nhận (GMT+7)"],...members.map(m=>[code,stamp(starts),m.mssv,m.name,m.group,m.status==="late"?"Đi muộn":m.status==="ontime"?"Đúng giờ":closed?"Vắng":"Chưa quét",stamp(m.scanned),stamp(m.received)])],code+"_"+date(starts).replace(/\//g,"-")+"_diem-danh.csv");
}
