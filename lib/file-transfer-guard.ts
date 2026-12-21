import {audit,fail,type Actor,type Runtime} from './forum';

export const LARGE_RESOURCE_THRESHOLD=1024*1024;
let isolateBusy=false;
// D1 coordinates isolates; the local flag stays held until response release.
export async function acquireLargeResource(e:Runtime,a:Actor){
 if(isolateBusy)fail(429,'MCP_RESOURCE_BUSY','正在发送大文件，请待其结束后再手动发起新请求');
 isolateBusy=true;const token=crypto.randomUUID(),time=Date.now();let claimed=false;
 const release=async()=>{try{if(claimed)await e.DB.prepare('DELETE FROM file_transfer_leases WHERE id=? AND token=?').bind('mcp-large',token).run()}finally{isolateBusy=false}};
 try{
  const r=await e.DB.prepare('INSERT INTO file_transfer_leases(id,token,expires_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at WHERE file_transfer_leases.expires_at<=?').bind('mcp-large',token,time+90000,time).run();
  if(!r.meta.changes)fail(429,'MCP_RESOURCE_BUSY','站点正在处理一个大文件响应，请稍后手动重试');claimed=true;
  for(const [id,limit] of [['large-resource:'+a.id,4],['large-resource:global',6]] as const){
   const window=Math.floor(time/60000)*60000;
   await e.DB.prepare('INSERT INTO auth_attempts(id,attempts,window_start) VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN window_start=excluded.window_start THEN attempts+1 ELSE 1 END,window_start=excluded.window_start').bind(id,window).run();
   if((await e.DB.prepare('SELECT attempts FROM auth_attempts WHERE id=?').bind(id).first<{attempts:number}>())!.attempts>limit)fail(429,'MCP_RESOURCE_RATE_LIMIT','大文件响应每身份每分钟最多 4 次、全站最多 6 次；请停止自动重试');
  }
  let released=false;return async()=>{if(released)return;released=true;await release().catch(()=>{});};
 }catch(error){await release().catch(()=>{});throw error}
}

// One standard MCP JSON message, emitted in bounded UTF-8 chunks. Avoid a
// whole-file JSON string and another whole UTF-8 copy of the base64 resource.
export function mcpFileResponse(id:unknown,payload:{meta:any;resource:{uri:string;mimeType:string;blob:string};release?:()=>Promise<void>},toolCall:boolean,e:Runtime,a:Actor){
 const {meta,resource}=payload;let blob=resource.blob;resource.blob='';
 const info=JSON.stringify({uri:resource.uri,mimeType:resource.mimeType});
 const prefix=toolCall?'"content":['+JSON.stringify({type:'text',text:JSON.stringify(meta)})+',{"type":"resource","resource":':'"contents":[';
 const head='{"jsonrpc":"2.0","id":'+JSON.stringify(id)+',"result":{'+prefix+info.slice(0,-1)+',"blob":"';
 const tail=toolCall?'"}}],"structuredContent":'+JSON.stringify(meta)+',"isError":false}}':'"}]}}';
 const encoder=new TextEncoder();let offset=0,phase=0,finished=false,timer:ReturnType<typeof setTimeout>;
 const finish=async()=>{if(finished)return;finished=true;clearTimeout(timer);blob='';await payload.release?.();};
 return new Response(new ReadableStream<Uint8Array>({
  start(controller){timer=setTimeout(()=>{controller.error(new Error('MCP_RESOURCE_RESPONSE_TIMEOUT'));void audit(e.DB,a,'MCP_RESOURCE_STREAM_FAILED',meta.attachment.id+' / RESPONSE_TIMEOUT',meta.attachment.topic_id).catch(()=>{});void finish()},30000)},
  async pull(controller){
   if(phase===0){phase=1;controller.enqueue(encoder.encode(head));return}
   if(offset<blob.length){const end=Math.min(offset+32768,blob.length);controller.enqueue(encoder.encode(blob.slice(offset,end)));offset=end;return}
   controller.enqueue(encoder.encode(tail));controller.close();await finish();
  },
  async cancel(){await audit(e.DB,a,'MCP_RESOURCE_STREAM_CANCELLED',meta.attachment.id,meta.attachment.topic_id).catch(()=>{});await finish()}
 }),{headers:{'Content-Type':'application/json','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
}
