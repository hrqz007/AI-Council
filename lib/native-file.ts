import {fail,ForumError} from './forum';
import {MCP_LARGE_FILE_LIMIT} from './file-policy';
import {NATIVE_TIMEOUT_MS} from './file-transfer-capabilities';

// Native import is optional. These are platform file origins, not arbitrary URLs.
export const NATIVE_IMPORT_LIMIT=10*1024*1024;
export function nativeFileUrl(raw:string){
 let u:URL;try{u=new URL(raw)}catch{fail(400,'FILE_REFERENCE_INVALID','平台文件句柄无效')}
 const h=u!.hostname;
 const allowed=h==='files.oaiusercontent.com'||/^[a-z0-9-]+\.oaiusercontent\.com$/.test(h)||/^oaisd(?:mnt|sor)pr[a-z0-9]+\.blob\.core\.windows\.net$/.test(h)||/^oaisdmntpr[a-z0-9-]+aws\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(h);
 if(u!.protocol!=='https:'||u!.port||u!.username||u!.password||u!.hash||!allowed)fail(400,'FILE_REFERENCE_ORIGIN_DENIED','只接受 ChatGPT 提供的受控文件下载句柄；不接受自定义网址或私网地址');
 return u!.href;
}

export async function importNativeParts(url:string,size:number,chunkBytes:number,save:(part:number,bytes:Uint8Array)=>Promise<void>,extendedBinary=false){
 const limit=extendedBinary?MCP_LARGE_FILE_LIMIT:NATIVE_IMPORT_LIMIT;
 if(size>limit)fail(413,'NATIVE_IMPORT_LIMIT','当前原生句柄导入应用上限为 '+limit+' 字节；更大文件使用受控 HTTPS 客户端',{limit_source:'application',limit_bytes:limit,actual_size_bytes:size});
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),NATIVE_TIMEOUT_MS);
 let sourceBody:ReadableStream<Uint8Array>|null=null;
 let phase='fetch',received=0,httpStatus:number|null=null;
 const details=(reason:string)=>({phase,reason,source_http_status:httpStatus,received_bytes:received,declared_bytes:size});
 try{
  // Do not forward Sites/agent credentials to a file host or follow redirects.
  const response=await fetch(nativeFileUrl(url),{redirect:'manual',signal:controller.signal});
  httpStatus=response.status;sourceBody=response.body;
  if(response.status>=300&&response.status<400)fail(502,'FILE_REFERENCE_FETCH_FAILED','文件源要求重定向；没有跟随或转发认证信息，请更新宿主文件句柄',details('REDIRECT_BLOCKED'));
  if(!response.ok)fail(502,'FILE_REFERENCE_FETCH_FAILED','文件源拒绝或未能响应；请从宿主取得新的授权文件句柄',details('HTTP_ERROR'));
  if(!response.body)fail(502,'FILE_REFERENCE_FETCH_FAILED','文件源未返回内容',details('EMPTY_BODY'));
  phase='validate_size';const length=response.headers.get('content-length');if(length!==null&&Number(length)!==size)fail(400,'SOURCE_SIZE_MISMATCH','平台文件字节数与声明不符',{...details('CONTENT_LENGTH_MISMATCH'),source_size_bytes:Number(length)});
  phase='read_body';
  await streamUploadParts(response.body,size,chunkBytes,async(part,bytes)=>{phase='save_part';await save(part,bytes);phase='read_body'},n=>{received=n});
 }catch(e){if(e instanceof ForumError){e.details={...details(e.code),...e.details};throw e}fail(502,'FILE_REFERENCE_FETCH_FAILED','原生文件传输未完成；诊断不包含源地址、响应内容或凭据',details(controller.signal.aborted?'TIMEOUT':phase==='fetch'?'NETWORK_OR_TLS':phase==='save_part'?'STORAGE_ERROR':'STREAM_ERROR'))}
 finally{clearTimeout(timer);if(sourceBody&&!sourceBody.locked)await sourceBody.cancel().catch(()=>{});controller.abort()}
}

// Shared bounded-memory writer. Source-specific validation stays with its caller.
export async function streamUploadParts(body:ReadableStream<Uint8Array>,size:number,chunkBytes:number,save:(part:number,bytes:Uint8Array)=>Promise<void>,progress:(received:number)=>void=()=>{}){
 const reader=body.getReader();let total=0,part=1,used=0,buffer=new Uint8Array(Math.min(chunkBytes,size));
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;progress(total);
  if(total>size)fail(413,'SOURCE_SIZE_MISMATCH','源文件超过声明大小',{reason:'BODY_TOO_LARGE',declared_bytes:size,received_bytes:total});
  let offset=0;while(offset<value.length){const n=Math.min(buffer.length-used,value.length-offset);buffer.set(value.subarray(offset,offset+n),used);offset+=n;used+=n;
   if(used===buffer.length){await save(part++,buffer);buffer=new Uint8Array(Math.max(0,Math.min(chunkBytes,size-(part-1)*chunkBytes)));used=0}
  }
 }
 if(total!==size)fail(400,'SOURCE_SIZE_MISMATCH','未取得完整的源文件字节',{reason:'BODY_TRUNCATED',declared_bytes:size,received_bytes:total});
 }finally{await reader.cancel().catch(()=>{})}
}
