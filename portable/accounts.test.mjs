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
const account="/api/account",book="/api/attendance",cameras="/api/cameras";
const form=(username)=>({action:"register",username,password:"sample phrase for testing only"});
test("registration, authentication, distinct attendance books, logout and access boundaries",async()=>{
  const db=openDatabase(":memory:");try{
    const a=client(db),b=client(db),anon=client(db);
    assert.equal((await anon.request(book)).status,401);
    assert.equal((await anon.request(book,null,{"oai-authenticated-user-id":"another-owner"})).status,401);
    assert.equal((await anon.request(account,form("foreign-form"),{Origin:"https://elsewhere.example"})).status,403);
    assert.equal((await a.request(account,form("teacher.a"))).status,200);
    const demoA=(await a.request(book)).data;
    assert.equal(demoA.courses.length,0);
    assert.equal(demoA.courseId,null);
    assert.equal(demoA.sessionId,null);
    const stamp=Date.now();
    const c=await a.request(book,{action:"create",code:"ET1-A",students:[{mssv:"00123",name:"Sinh viên A",group:"ET1"}],hours:{starts:stamp-5000,late:stamp+60000}});
    assert.equal(c.status,200);
    const scan={action:"scan",sessionId:c.data.sessionId,raw:"00123",scanned:Date.now()};
    assert.equal((await a.request(book,scan)).data.member.status,"ontime");assert.equal((await a.request(book,scan)).data.kind,"duplicate");
    assert.equal((await b.request(account,form("teacher.b"))).status,200);
    const bCopy=(await b.request(book+"?course="+c.data.courseId+"&session="+c.data.sessionId)).data;
    assert.ok(bCopy.courses.every(x=>x.code!=="ET1-A"));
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
test("shared rooms, weekly recurring schedules, edit, delete, auto-close, and roster sync",async()=>{
  const db=openDatabase(":memory:");try{
    const a=client(db),b=client(db);
    assert.equal((await a.request(account,form("teacher.a"))).status,200);
    assert.equal((await b.request(account,form("teacher.b"))).status,200);

    const createdRoom=await a.request(cameras,{action:"create",label:"D9-103"});
    assert.equal(createdRoom.status,200);
    const roomId=createdRoom.data.roomId;
    assert.equal((await b.request(cameras,{action:"create",label:"d9-103"})).status,409);

    const bSnap=await b.request(book);
    assert.equal(bSnap.status,200);
    assert.ok(bSnap.data.rooms.some(r=>r.id===roomId && r.label==="D9-103"));

    const now=Date.now();
    const weekMs=7*86400000;
    const baseStart=now-5*60000;
    const baseLate=baseStart+15*60000;
    const baseClose=baseStart+120*60000;

    const series=await a.request(book,{
      action:"create",
      code:"ET2010",
      title:"Tín hiệu và hệ thống",
      students:[{mssv:"20260001",name:"Nguyễn Văn A",group:"ET1"}],
      hours:{starts:baseStart,late:baseLate,closesAt:baseClose,roomId,repeatWeeks:4},
    });
    assert.equal(series.status,200);
    assert.equal(series.data.sessionIds.length,4);
    assert.equal(series.data.sessionId,series.data.sessionIds[0]);

    const snapA=await a.request(book+"?course="+series.data.courseId);
    assert.equal(snapA.status,200);
    assert.equal(snapA.data.sessionId,series.data.sessionIds[0]);
    const courseSessions=snapA.data.sessions
      .filter(s=>s.courseId===series.data.courseId)
      .sort((x,y)=>x.starts-y.starts);
    assert.equal(courseSessions.length,4);
    assert.ok(courseSessions[0].seriesId);
    for(let i=0;i<4;i++){
      assert.equal(courseSessions[i].starts,baseStart+i*weekMs);
      assert.equal(courseSessions[i].late,baseLate+i*weekMs);
      assert.equal(courseSessions[i].closesAt,baseClose+i*weekMs);
      assert.equal(courseSessions[i].roomId,roomId);
      assert.equal(courseSessions[i].roomLabel,"D9-103");
      assert.equal(courseSessions[i].seriesId,courseSessions[0].seriesId);
    }

    // Overlapping session for the same course must be rejected.
    const overlap=await a.request(book,{
      action:"open",
      courseId:series.data.courseId,
      hours:{starts:baseStart+weekMs+30*60000,late:baseStart+weekMs+45*60000,closesAt:baseStart+weekMs+150*60000,roomId},
    });
    assert.equal(overlap.status,409);

    // Importing a new student propagates to all unclosed sessions of that course.
    const imported=await a.request(book,{
      action:"import",
      courseId:series.data.courseId,
      students:[{mssv:"20260002",name:"Trần Thị B",group:"ET1"}],
    });
    assert.equal(imported.status,200);
    assert.equal(imported.data.count,1);
    const week2Snap=await a.request(book+"?session="+series.data.sessionIds[1]);
    assert.equal(week2Snap.data.members.length,2);
    assert.ok(week2Snap.data.members.some(m=>m.mssv==="20260002"));

    // Edit week 2 (shift by 1 hour and clear room).
    const shiftedStart=baseStart+weekMs+3600000;
    const edited=await a.request(book,{
      action:"update_session",
      sessionId:series.data.sessionIds[1],
      hours:{starts:shiftedStart,late:shiftedStart+15*60000,closesAt:shiftedStart+90*60000,roomId:null},
    });
    assert.equal(edited.status,200);
    const afterEdit=await a.request(book+"?session="+series.data.sessionIds[1]);
    const week2=afterEdit.data.sessions.find(s=>s.id===series.data.sessionIds[1]);
    assert.equal(week2.starts,shiftedStart);
    assert.equal(week2.roomId,null);
    assert.equal(week2.roomLabel,null);

    // Another instructor cannot edit or delete teacher.a's sessions.
    assert.equal((await b.request(book,{action:"update_session",sessionId:series.data.sessionIds[1],hours:{starts:shiftedStart,late:shiftedStart+15*60000}})).status,404);
    assert.equal((await b.request(book,{action:"delete_session",sessionId:series.data.sessionIds[2]})).status,404);

    // Delete week 3 (holiday week).
    const deleted=await a.request(book,{action:"delete_session",sessionId:series.data.sessionIds[2]});
    assert.equal(deleted.status,200);
    assert.equal(deleted.data.deleted,series.data.sessionIds[2]);
    const afterDelete=await a.request(book+"?course="+series.data.courseId);
    assert.equal(afterDelete.data.sessions.filter(s=>s.courseId===series.data.courseId).length,3);

    // Different instructor can schedule an overlapping class in the same shared room.
    const classB=await b.request(book,{
      action:"create",
      code:"IT3010",
      title:"Cấu trúc dữ liệu",
      students:[{mssv:"20260099",name:"Lê Văn C",group:"IT1"}],
      hours:{starts:baseStart+60000,late:baseLate+60000,closesAt:baseClose+60000,roomId},
    });
    assert.equal(classB.status,200);

    // GET /api/cameras shows shared schedule with correct owned flags.
    const camA=(await a.request(cameras)).data.rooms.find(r=>r.id===roomId);
    const camB=(await b.request(cameras)).data.rooms.find(r=>r.id===roomId);
    assert.ok(camA.schedule.some(s=>s.courseCode==="ET2010" && s.owned===true));
    assert.ok(camA.schedule.some(s=>s.courseCode==="IT3010" && s.owned===false));
    assert.ok(camB.schedule.some(s=>s.courseCode==="IT3010" && s.owned===true));
    assert.ok(camB.schedule.some(s=>s.courseCode==="ET2010" && s.owned===false));

    // Auto-closed session blocks webcam/manual scans.
    const autoClosed=await a.request(book,{
      action:"create",
      code:"ET2011",
      students:[{mssv:"20260010",name:"Phạm D",group:"ET2"},{mssv:"20260011",name:"Nguyễn E",group:"ET2"}],
      hours:{starts:now-3600000,late:now-3000000,closesAt:now-60000},
    });
    assert.equal(autoClosed.status,200);
    const blockedScan=await a.request(book,{action:"scan",sessionId:autoClosed.data.sessionId,raw:"20260010",scanned:Date.now()});
    assert.equal(blockedScan.status,409);

    // Update course code/title, delete a student, and delete a course cleanly.
    const renamedCourse=await a.request(book,{action:"update_course",courseId:autoClosed.data.courseId,code:"ET2012",title:"Điện tử mới"});
    assert.equal(renamedCourse.status,200);
    const afterCourseEdit=(await a.request(book+"?course="+autoClosed.data.courseId)).data;
    assert.equal(afterCourseEdit.courses.find(c=>c.id===autoClosed.data.courseId).code,"ET2012");

    // Non-owner cannot update or delete another instructor's course.
    assert.equal((await b.request(book,{action:"update_course",courseId:autoClosed.data.courseId,code:"HACK",title:""})).status,404);
    assert.equal((await b.request(book,{action:"delete_course",courseId:autoClosed.data.courseId})).status,404);

    // Delete student from course.
    assert.equal((await a.request(book,{action:"delete_student",courseId:autoClosed.data.courseId,mssv:"20260011"})).status,200);
    const afterStudentDelete=(await a.request(book+"?course="+autoClosed.data.courseId)).data;
    assert.equal(afterStudentDelete.students.length,1);

    // Delete course cascades sessions & students.
    assert.equal((await a.request(book,{action:"delete_course",courseId:autoClosed.data.courseId})).status,200);
    const afterCourseDelete=(await a.request(book)).data;
    assert.ok(afterCourseDelete.courses.every(c=>c.id!==autoClosed.data.courseId));
  }finally{db.close();}
});
