import test from "node:test";
import assert from "node:assert/strict";
import {openDatabase} from "./db.mjs";
import {serveApi} from "../built/api.mjs";
function client(db, verifiedOwner=null) {
  let cookie="";
  return {
    async request(path,body,extra={}) {
      const url="https://lopqr.example"+path;
      const options=body?{method:"POST",body:JSON.stringify(body)}:{};
      const response=await serveApi(new Request(url,{...options,headers:{"Content-Type":"application/json",Origin:"https://lopqr.example",Cookie:cookie,...extra}}),db,verifiedOwner,"local-test");
      const value=response.headers.get("set-cookie");
      if(value){assert.match(value,/HttpOnly; SameSite=Lax/);assert.match(value,/Secure/);cookie=value.split(";")[0];}
      return {status:response.status,data:await response.json()};
    },
    getCookie:()=>cookie,
  };
}
const account="/api/account",book="/api/attendance";
const form=(username)=>({action:"register",username,password:"sample phrase for testing only"});
test("registration, authentication, distinct attendance books, logout and access boundaries",async()=>{
  const db=openDatabase(":memory:");try{
    const a=client(db),b=client(db),anon=client(db);
    assert.equal((await anon.request(book)).status,401);
    assert.equal((await anon.request(book,null,{"oai-authenticated-user-id":"another-owner"})).status,401);
    assert.equal((await anon.request(account,form("foreign-form"),{Origin:"https://elsewhere.example"})).status,403);
    assert.equal((await a.request(account,form("teacher.a"))).status,200);
    const demoA=(await a.request(book)).data;assert.equal(demoA.courses[0].code,"MI1041");
    const stamp=Date.now();
    const c=await a.request(book,{action:"create",code:"ET1-A",students:[{mssv:"00123",name:"Sinh viên A",group:"ET1"}],hours:{starts:stamp-5000,late:stamp+60000}});
    assert.equal(c.status,200);
    const scan={action:"scan",sessionId:c.data.sessionId,raw:"00123",scanned:Date.now()};
    assert.equal((await a.request(book,scan)).data.member.status,"ontime");assert.equal((await a.request(book,scan)).data.kind,"duplicate");
    assert.equal((await b.request(account,form("teacher.b"))).status,200);
    const bCopy=(await b.request(book+"?course="+c.data.courseId+"&session="+c.data.sessionId)).data;
    assert.ok(bCopy.courses.every(x=>x.code!=="ET1-A"));assert.notEqual(demoA.courseId,bCopy.courseId);
    assert.equal((await b.request(book,scan)).status,404);assert.equal((await b.request(book,{action:"close",sessionId:c.data.sessionId})).status,404);
    const previousCookie=a.getCookie();
    assert.equal((await a.request(account,{action:"logout"})).status,200);
    assert.equal((await anon.request(book,null,{Cookie:previousCookie})).status,401);
    assert.equal((await a.request(account,{action:"login",username:"teacher.a",password:"incorrect"})).status,401);
    assert.equal((await a.request(account,{...form("teacher.a"),action:"login"})).status,200);
    assert.equal((await a.request(book+"?session="+c.data.sessionId)).data.members[0].mssv,"00123");
    assert.equal((await anon.request(account,{...form("false.claim"),keepClasses:true})).status,403);
  }finally{db.close();}
});
test("a verified prior owner can link their own existing roster to a new login",async()=>{
  const db=openDatabase(":memory:");try{
    db.prepare("INSERT INTO courses (id,owner,code,title,sample,created) VALUES(?,?,?,?,0,?)").bind("old-course","old-owner","LỚP-CŨ","",Date.now()).run();
    const a=client(db,"old-owner"),independent=client(db);
    assert.equal((await a.request(account)).data.previous,true);
    assert.equal((await independent.request(account)).data.previous,false);
    assert.equal((await a.request(account,{...form("same.owner"),keepClasses:true})).status,200);
    await independent.request(account,{...form("same.owner"),action:"login"});
    assert.equal((await independent.request(book)).data.courseId,"old-course");
    const wrong=client(db,"unrelated-owner");
    assert.equal((await wrong.request(account,{action:"previous"})).status,400);
  }finally{db.close();}
});
