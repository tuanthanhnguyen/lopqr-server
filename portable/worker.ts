import { serveApi } from "../lib/serve-api";
export default {
  async fetch(request:Request,env:{DB:D1Database;ADMIN_USERNAMES?:string;ASSETS:{fetch:(r:Request)=>Promise<Response>}}){
    if(new URL(request.url).pathname.startsWith("/api/")) {
      return serveApi(request,env.DB,null,request.headers.get("cf-connecting-ip")||"unknown",env.ADMIN_USERNAMES);
    }
    return env.ASSETS.fetch(request);
  }
};
