import { RequestIssue } from "./attendance-server";

const DAY = 86400000;
const LIFE = 7 * DAY;
const enc = new TextEncoder();
const hex = (data: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(data as ArrayBuffer), b => b.toString(16).padStart(2, "0")).join("");
const randomHex = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
async function digest(s: string) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }

async function passwordHash(password: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name:"PBKDF2", hash:"SHA-512", salt:enc.encode(salt), iterations:100000 }, key, 256);
  return hex(bits);
}
function equalHash(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i=0;i<a.length;i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function cookieInfo(req: Request) {
  const url = new URL(req.url);
  const local = url.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(url.hostname);
  return { key:local ? "lopqr_dev" : "__Host-lopqr", secure:local ? "" : "; Secure" };
}
function cookie(req: Request, value: string, age: number) {
  const {key,secure}=cookieInfo(req);
  return key+"="+value+"; Path=/; HttpOnly; SameSite=Lax; Max-Age="+age+secure;
}
async function cookieHash(req: Request) {
  const prefix=cookieInfo(req).key+"=";
  const value=(req.headers.get("Cookie")||"").split(";").map(s=>s.trim()).find(s=>s.startsWith(prefix))?.slice(prefix.length);
  return value && /^[a-f0-9]{64}$/.test(value) ? digest(value) : null;
}
export type AccountSession={owner:string; username:string};
export async function current(db:D1Database, req:Request): Promise<AccountSession|null> {
  const key=await cookieHash(req);
  if(!key)return null;
  return db.prepare("SELECT owner, username FROM login_sessions WHERE token_hash=? AND expires>?").bind(key,Date.now()).first<AccountSession>();
}
async function prepareLogin(db:D1Database,req:Request,owner:string,username:string) {
  const now=Date.now(),token=randomHex(32),hashed=await digest(token);
  const statements = [
    db.prepare("DELETE FROM login_sessions WHERE expires<=?").bind(now),
    db.prepare("INSERT INTO login_sessions (token_hash,owner,username,expires) VALUES(?,?,?,?)").bind(hashed,owner,username,now+LIFE)
  ];
  return {statements,header:cookie(req,token,LIFE/1000)};
}
async function limit(db:D1Database, scope:string, identity:string, max:number, span:number) {
  const now=Date.now(), bucket=scope+":"+await digest(identity)+":"+Math.floor(now/span);
  const q="INSERT INTO login_limits (bucket, attempts, expires) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=login_limits.attempts+1 RETURNING attempts";
  const n=await db.prepare(q).bind(bucket,now+span).first<{attempts:number}>();
  if(!n || n.attempts>max)throw new RequestIssue("Bạn đã thử nhiều lần. Hãy thử lại sau ít phút.",429);
}
async function legacyExists(db:D1Database,verifiedOwner:string|null) {
  return !!verifiedOwner && !!await db.prepare("SELECT id FROM courses WHERE owner=? LIMIT 1").bind(verifiedOwner).first();
}
type AccountBody={action?:unknown;username?:unknown;password?:unknown;keepClasses?:unknown};
export async function accountStatus(db:D1Database,req:Request,verifiedOwner:string|null) {
  const user=await current(db,req);
  return {user:user?{username:user.username}:null,previous:user?false:await legacyExists(db,verifiedOwner)};
}
export async function accountAction(db:D1Database,req:Request,input:AccountBody,verifiedOwner:string|null,ip:string) {
  const action=input.action;
  if(action==="logout") {
    const hash=await cookieHash(req);
    if(hash) await db.prepare("DELETE FROM login_sessions WHERE token_hash=?").bind(hash).run();
    return {data:{user:null},header:cookie(req,"",0)};
  }
  if(action==="previous" && verifiedOwner && await legacyExists(db,verifiedOwner)){
    const login=await prepareLogin(db,req,verifiedOwner,"Giảng viên");
    await db.batch(login.statements);
    return {data:{user:{username:"Giảng viên"}},header:login.header};
  }
  if(action!=="register" && action!=="login") throw new RequestIssue("Thao tác tài khoản không hợp lệ.");
  const username=typeof input.username==="string"?input.username.trim().toLowerCase():"";
  const password=input.password;
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username)) throw new RequestIssue("Tên đăng nhập cần 3–40 ký tự gồm chữ không dấu, số, dấu chấm, gạch ngang hoặc gạch dưới.");
  if(typeof password!=="string" || password.length===0 || password.length>128 || (action==="register" && password.length<12))
    throw new RequestIssue("Mật khẩu mới cần từ 12 đến 128 ký tự.");
  const span=10*60000;
  await db.prepare("DELETE FROM login_limits WHERE expires<?").bind(Date.now()).run();
  await limit(db,"ip-"+action,ip,action==="register"?20:100,span);
  if(action==="login") await limit(db,"login-name",username,15,span);
  if(action==="register"){
    const inherited=input.keepClasses===true && await legacyExists(db,verifiedOwner);
    if(input.keepClasses===true && !inherited)throw new RequestIssue("Phiên truy cập sổ cũ đã hết. Vui lòng tải lại trang.",403);
    const owner=inherited?verifiedOwner!:"local:"+crypto.randomUUID();
    const salt=randomHex(16),hash=await passwordHash(password,salt),login=await prepareLogin(db,req,owner,username);
    // Full account and its first session are created together. Names never grant access to legacy data.
    try { await db.batch([db.prepare("INSERT INTO instructor_accounts(username,owner,salt,password_hash) VALUES(?,?,?,?)").bind(username,owner,salt,hash),...login.statements]); }
    catch(e){if(String(e).includes("UNIQUE constraint") || (e as { code?: string })?.code === "23505")throw new RequestIssue("Tên đăng nhập đã có người dùng hoặc sổ cũ đã gắn với một tài khoản.",409);throw e;}
    return {data:{user:{username}},header:login.header};
  }
  const account=await db.prepare("SELECT owner,salt,password_hash FROM instructor_accounts WHERE username=?").bind(username).first<{owner:string;salt:string;password_hash:string}>();
  const hash=await passwordHash(password,account?.salt??"00000000000000000000000000000000");
  if(!equalHash(hash,account?.password_hash??"0".repeat(64))||!account) throw new RequestIssue("Tên đăng nhập hoặc mật khẩu chưa đúng.",401);
  const login=await prepareLogin(db,req,account.owner,username);
  await db.batch(login.statements);
  return {data:{user:{username}},header:login.header};
}
