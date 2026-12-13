import { serveApi } from "../lib/serve-api";
export default {
  async fetch(request:Request,env:{DB:D1Database;ASSETS:{fetch:(r:Request)=>Promise<Response>}}){
    if(new URL(request.url).pathname.startsWith("/api/")) {
      return serveApi(request,env.DB,null,request.headers.get("cf-connecting-ip")||"unknown");
    }
    return env.ASSETS.fetch(request);
  }
};
