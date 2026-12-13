import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function openDatabase(file, migrations = fileURLToPath(new URL("../migrations/",import.meta.url))) {
  if(file!==":memory:") mkdirSync(dirname(resolve(file)),{recursive:true,mode:0o700});
  const db=new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;");
  const files=readdirSync(migrations).filter(s=>/^\d+.*\.sql$/.test(s)).sort();
  db.exec("BEGIN IMMEDIATE");
  try {
    const version=db.prepare("PRAGMA user_version").get().user_version;
    if(version>files.length)throw new Error("The database is newer than this version of LopQR.");
    for(let i=version;i<files.length;i++)db.exec(readFileSync(resolve(migrations,files[i]),"utf8"));
    db.exec("PRAGMA user_version="+files.length+"; COMMIT");
  } catch(e){db.exec("ROLLBACK");db.close();throw e;}
  function statement(sql, values=[]) {
    const stmt=db.prepare(sql);
    return {bind:(...args)=>statement(sql,args),first:()=>stmt.get(...values)??null,all:()=>({results:stmt.all(...values)}),
      run:()=>({meta:{changes:Number(stmt.run(...values).changes)}})};
  }
  return { prepare:statement,close:()=>db.close(),batch:(statements)=>{
    db.exec("BEGIN IMMEDIATE");
    try{const out=statements.map(s=>s.run());db.exec("COMMIT");return out;}
    catch(e){db.exec("ROLLBACK");throw e;}
  }};
}
