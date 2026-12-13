import { current,accountStatus,accountAction } from "./accounts";
import { adminAction, adminOverview } from "./admin-server";
import { RequestIssue,snapshot,change } from "./attendance-server";

import {
  cameraRooms,
  changeCameraRoom,
  deviceAccess,
  deviceBasePath,
  deviceClaim,
  deviceIssue,
  deviceScan,
  deviceScanBatch,
  deviceSession,
  parseTelemetryHeaders,
  recordCameraScanIssue,
  recordDeviceTelemetry,
} from "./camera-device";

const json=(data:unknown,status=200,cookie?:string)=> {
  const headers=new Headers({"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"});
  if(cookie)headers.set("Set-Cookie",cookie);
  return Response.json(data,{status,headers});
};
async function readBody(req:Request,max:number) {
  const url=new URL(req.url),origin=req.headers.get("Origin");
  if(req.headers.get("Sec-Fetch-Site")==="cross-site" || (origin && origin!==url.origin))
    throw new RequestIssue("Yêu cầu đến từ địa chỉ khác.",403);
  if(!req.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) throw new RequestIssue("Dữ liệu cần ở dạng JSON.",415);
  if(Number(req.headers.get("Content-Length")||0)>max)throw new RequestIssue("Nội dung quá lớn.",413);
  const reader=req.body?.getReader();if(!reader)throw new RequestIssue("Thiếu dữ liệu.");
  const decoder=new TextDecoder();let raw="",count=0;
  while(true){const next=await reader.read();if(next.done)break;count+=next.value.byteLength;if(count>max){await reader.cancel();throw new RequestIssue("Nội dung quá lớn.",413);}raw+=decoder.decode(next.value,{stream:true});}
  raw+=decoder.decode();
  let data;try{data=JSON.parse(raw);}catch{throw new RequestIssue("Nội dung gửi lên không đúng định dạng.");}
  if(!data || typeof data!=="object" || Array.isArray(data))throw new RequestIssue("Thiếu dữ liệu.");
  return data;
}
// Only the managed Sites adapter is permitted to supply a verified legacy identity.
export async function serveApi(req:Request, db:D1Database|undefined, verifiedOwner:string|null, ip:string, adminUsernames?:string) {
  const received=Date.now(),url=new URL(req.url);
  const devicePath = url.pathname.startsWith(deviceBasePath + "/");
  try{
    if(!db)throw new Error("DB binding unavailable");
    if (devicePath) {
      const route = url.pathname.slice(deviceBasePath.length);
      if (route !== "/session" && route !== "/scans" && route !== "/scans/batch" && route !== "/claim") {
        throw deviceIssue("not_found", 404, "Unknown device route.");
      }
      if (req.method !== (route === "/session" ? "GET" : "POST")) {
        throw deviceIssue("method_not_allowed", 405, "Incorrect HTTP method.");
      }
      const telemetry = parseTelemetryHeaders(req, route === "/session" ? url : undefined);
      if (route === "/claim") {
        let body;
        try {
          body = await readBody(req, 1024);
        } catch (error) {
          if (!(error instanceof RequestIssue)) throw error;
          throw deviceIssue("invalid_body", error.status, "Send an application/json object of at most 1024 bytes.");
        }
        return json(await deviceClaim(db, body, received, ip, telemetry));
      }
      const access = await deviceAccess(db, req);
      if (route === "/session") {
        const data = await deviceSession(db, access, received);
        await recordDeviceTelemetry(db, access.id, received, telemetry.pendingCount, telemetry.reviewCount);
        return json(data);
      }
      const maxBytes = route === "/scans/batch" ? 16384 : 2048;
      let body;
      try {
        body = await readBody(req, maxBytes);
      } catch (error) {
        if (!(error instanceof RequestIssue)) throw error;
        throw deviceIssue("invalid_body", error.status, `Send an application/json object of at most ${maxBytes} bytes.`);
      }
      if (route === "/scans/batch") {
        return json(await deviceScanBatch(db, access, body, received, telemetry));
      }
      try {
        const out = await deviceScan(db, access, body, received);
        await recordDeviceTelemetry(db, access.id, received, telemetry.pendingCount, telemetry.reviewCount);
        return json(out);
      } catch (error) {
        if (!(error instanceof RequestIssue && error.status === 401)) {
          if (error instanceof RequestIssue) {
            const errCode = (error.extra as { code?: string })?.code || "invalid_scan";
            await recordCameraScanIssue(db, access.id, body, error.status, errCode, error.message, received).catch(() => {});
          }
          await recordDeviceTelemetry(db, access.id, received, telemetry.pendingCount, telemetry.reviewCount).catch(() => {});
        }
        throw error;
      }
    }
    if(req.method!=="GET" && req.method!=="POST")return json({error:"Phương thức không hợp lệ."},405);
    if(url.pathname==="/api/account"){
      if(req.method==="GET")return json(await accountStatus(db,req,verifiedOwner,adminUsernames));
      const result=await accountAction(db,req,await readBody(req,3000),verifiedOwner,ip,adminUsernames);
      return json(result.data,200,result.header);
    }
    if(url.pathname!=="/api/attendance" && url.pathname!=="/api/cameras" && url.pathname!=="/api/admin")return json({error:"Không tìm thấy trang."},404);
    const session=await current(db,req,adminUsernames);
    if(!session)throw new RequestIssue("Đăng nhập LớpQR để mở sổ điểm danh.",401);
    if (url.pathname === "/api/admin") {
      if (session.role !== "admin") {
        throw new RequestIssue("Chỉ quản trị viên hệ thống mới có quyền truy cập.", 403);
      }
      return json(req.method === "GET"
        ? await adminOverview(db, received, adminUsernames)
        : await adminAction(db, session, await readBody(req, 4096), received, adminUsernames));
    }
    if (url.pathname === "/api/cameras") {
      const isAdmin = session.role === "admin";
      return json(req.method === "GET" ? await cameraRooms(db, session.owner, received, isAdmin) :
        await changeCameraRoom(db, session.owner, await readBody(req, 4096), received, isAdmin));
    }
    if(req.method==="GET")return json(await snapshot(db,session.owner,url.searchParams.get("course"),url.searchParams.get("session")));
    return json(await change(db,session.owner,await readBody(req,500000),received));
  }catch(e){
    if (e instanceof RequestIssue) {
      const response = json({ error: e.message, ...e.extra }, e.status);
      if (devicePath && e.status === 401) response.headers.set("WWW-Authenticate", 'Bearer realm="LopQR"');
      return response;
    }
    console.error("LopQR API error",e instanceof Error?e.name:"Error");
    if (devicePath) return json({ code: "server_error", error: "Temporarily unavailable." }, 500);
    return json({error:"Máy chủ chưa xử lý được yêu cầu. Vui lòng thử lại."},500);
  }
}
