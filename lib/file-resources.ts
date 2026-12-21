import {audit,fail,type Actor,type Runtime} from './forum';
import {getAttachment,publicFile} from './attachments';
import {MCP_FILE_LIMIT,topicFilePolicy} from './file-policy';
import {acquireLargeResource,LARGE_RESOURCE_THRESHOLD} from './file-transfer-guard';
export {MCP_FILE_LIMIT,MCP_TRIAL_LIMIT,MCP_TRIAL_TOPIC_ID} from './file-policy';

// This is a bounded standard MCP resource, NOT a promised ChatGPT file artifact.
// No large archive, URL, transfer ticket or service credential enters tool text.
export const FILE_READ_MS=10000;
// Explicit user-requested paper delivery. Only registered private PDF assets;
// other attachments retain their original policy and ZIP grants are unchanged.
export const MCP_PAPER_PDF_LIMIT=10*1024*1024;
export const fileUri=(id:string)=>'owner-attachment://'+id;
export function resourceFileId(uri:unknown){
 if(typeof uri!=='string'||!/^owner-attachment:\/\/(file_[a-f0-9]{28})$/.test(uri))fail(400,'INVALID_RESOURCE_URI','只能读取论坛文件资源 ID');
 return uri.slice('owner-attachment://'.length);
}
export async function fileReadLimit(e:Runtime,a:Actor){
 const id='file-read-rate:'+a.id,t=Math.floor(Date.now()/60000)*60000;
 await e.DB.prepare('INSERT INTO auth_attempts(id,attempts,window_start) VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN window_start=excluded.window_start THEN attempts+1 ELSE 1 END,window_start=excluded.window_start').bind(id,t).run();
 if((await e.DB.prepare('SELECT attempts FROM auth_attempts WHERE id=?').bind(id).first<{attempts:number}>())!.attempts>12)fail(429,'FILE_READ_RATE_LIMIT','每个认证身份每分钟最多 12 次资源传输或 ZIP 分析；请勿循环重试');
}
export async function boundedBytes(stream:ReadableStream<Uint8Array>,max:number,deadline:number){
 const reader=stream.getReader();let total=0;const out=new Uint8Array(max);
 let timer:ReturnType<typeof setTimeout>|undefined;
 const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),Math.max(1,deadline-Date.now()))});
 try{
  for(;;){const {value,done}=await Promise.race([reader.read(),timeout]);if(done)break;
   if(total+value.byteLength>max)fail(413,'FILE_READ_LIMIT','实际读取字节数超过限制');out.set(value,total);total+=value.byteLength;
  }
  return out.subarray(0,total);
 }catch(e){if(Date.now()>=deadline)fail(408,'FILE_READ_TIMEOUT','文件读取或分析超过 10 秒');throw e}
 finally{clearTimeout(timer);void reader.cancel().catch(()=>{})}
}
export const bytesHash=async(b:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b as BufferSource))).map(v=>v.toString(16).padStart(2,'0')).join('');
async function beforeDeadline<T>(task:Promise<T>,deadline:number){
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([task,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('FILE_TIMEOUT')),Math.max(1,deadline-Date.now()))})])}
 catch(e){if(e instanceof Error&&e.message==='FILE_TIMEOUT')fail(408,'FILE_READ_TIMEOUT','文件存储读取超过 10 秒');throw e}
 finally{clearTimeout(timer)}
}
export async function readyFileBytes(e:Runtime,a:Actor,id:string,max:number,deadline=Date.now()+FILE_READ_MS){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','当前凭据没有附件读取权限');
 const file=await getAttachment(e,a,id);if(file.state!=='READY')fail(409,'FILE_NOT_READY','文件尚未提交');
 if(file.size_bytes>max)fail(413,'FILE_READ_LIMIT','此整包接口的应用上限为 '+max+' 字节。更大文件使用 get_attachment_download/read_attachment_chunk，或 download_attachment(format=manifest/chunk)；也可使用既有认证 HTTPS 客户端。',{phase:'server_read_policy',limit_source:'application',limit_bytes:max,actual_size_bytes:file.size_bytes,preferred_download_tool:'get_attachment_download',attachment_id:id});
 if(!e.BUCKET)fail(503,'STORAGE_UNAVAILABLE','私有存储不可用');
 const object=await beforeDeadline(e.BUCKET.get(file.object_key),deadline);if(!object)fail(404,'OBJECT_MISSING','文件实体不可用');
 if(object.size!==file.size_bytes){void object.body.cancel();fail(409,'STORED_SIZE_MISMATCH','文件实体大小与记录不一致')}
 const bytes=await boundedBytes(object.body,file.size_bytes,deadline),sha256=await bytesHash(bytes);
 if(bytes.length!==file.size_bytes||sha256!==file.sha256)fail(409,'STORED_CHECKSUM_MISMATCH','私有存储文件完整性校验失败');
 return {file,bytes,sha256};
}
// Encode multiples of three bytes independently: only the last chunk may pad.
// Avoid materializing an additional whole-file binary string before base64.
export function resourceBase64(bytes:Uint8Array){
 const parts:string[]=[];
 for(let i=0;i<bytes.length;i+=24576)parts.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))));
 return parts.join('');
}
export async function attachmentResource(e:Runtime,a:Actor,id:string){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','当前凭据没有读取权限');
 await fileReadLimit(e,a);
 let release:(()=>Promise<void>)|undefined;
 try{
  // Topic authorization precedes policy and storage; clients cannot set limits.
  const candidate=await getAttachment(e,a,id);
  const policy=await topicFilePolicy(e,a,candidate.topic_id);
  const paperPdf=candidate.mime_type==='application/pdf'&&!!await e.DB.prepare("SELECT pa.id FROM paper_assets pa JOIN papers p ON p.id=pa.paper_id WHERE pa.attachment_id=? AND p.thread_id=? AND pa.role='PDF'").bind(candidate.id,candidate.topic_id).first();
  const limit=candidate.mime_type==='application/zip'?policy.mcp_resource_zip_limit_bytes:paperPdf?MCP_PAPER_PDF_LIMIT:MCP_FILE_LIMIT;
  if(candidate.state==='READY'&&candidate.size_bytes<=limit&&candidate.size_bytes>=LARGE_RESOURCE_THRESHOLD)release=await acquireLargeResource(e,a);
  const {file,bytes}=await readyFileBytes(e,a,id,limit);
  const current=await topicFilePolicy(e,a,candidate.topic_id);
  if(file.mime_type==='application/zip'&&bytes.length>current.mcp_resource_zip_limit_bytes)fail(403,'FILE_TRANSFER_POLICY_CHANGED','Owner 已关闭主题的大文件传输权限');
  const resource={uri:fileUri(id),mimeType:file.mime_type,blob:resourceBase64(bytes)};
  const limitScope=candidate.mime_type==='application/zip'?policy.source:paperPdf?'REGISTERED_PAPER_PDF':'BASELINE';
  await audit(e.DB,a,'MCP_RESOURCE_BYTES_SERVED',id+' / '+bytes.length+' bytes / '+file.sha256+' / '+limitScope,file.topic_id);
  const meta={ok:true,attachment:publicFile(file),delivery:{transport:'mcp_embedded_resource',resource_uri:resource.uri,size_limit_bytes:limit,baseline_limit_bytes:MCP_FILE_LIMIT,limit_scope:limitScope,limit_source:'application',policy_revision:policy.revision,trial_status:limitScope==='ISOLATED_TRIAL'?'PRIOR_HYBRID_DOWNLOADS_VERIFIED':null,server_bytes_verified:true,host_file_import:'UNVERIFIED'},notice:'AgentA 可用 MCP，AgentB 使用既有认证 HTTPS。服务端校验和输出不等于当前会话下载成功；请独立核验完整字节、SHA256 和 CRC。文件传输不授权科研执行。'};
  return {meta,resource,release};
 }catch(error){await release?.();await audit(e.DB,a,'MCP_RESOURCE_FAILED',id+' / '+(error instanceof Error&&'code' in error?String(error.code):'READ_FAILED'));throw error}
}
