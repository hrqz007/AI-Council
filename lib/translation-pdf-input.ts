// Stored PDF sources can be as large as the site's upload limit. In that case
// hash the R2 stream once per immutable version, then give PDF.js random access
// for the page it needs. Do not hold a second whole-file buffer beside PDF.js.
import {getDocumentProxy,getResolvedPDFJS} from 'unpdf';
import {createHash} from 'node:crypto';
import {fail,type Actor,type Runtime} from './forum';
import {getAttachment} from './attachments';
import {readyFileBytes,boundedBytes} from './file-resources';
import {FILE_MAX_BYTES} from './file-transfer-capabilities';

const DIRECT_READ_BYTES=4*1024*1024;
const RANGE_BYTES=512*1024;
const options={isEvalSupported:false,enableXfa:false,useSystemFonts:false,disableFontFace:true,useWorkerFetch:false,useWasm:false,verbosity:0};
const verifiedVersions=new Set<string>();

async function verifiedObject(e:Runtime,a:Actor,file:Awaited<ReturnType<typeof getAttachment>>){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','当前凭据没有附件读取权限');
 if(file.state!=='READY')fail(409,'FILE_NOT_READY','文件尚未提交');
 if(file.size_bytes>FILE_MAX_BYTES)fail(413,'FILE_READ_LIMIT','论文 PDF 超过 100 MB 翻译上限',{limit_bytes:FILE_MAX_BYTES,actual_size_bytes:file.size_bytes});
 if(!e.BUCKET)fail(503,'STORAGE_UNAVAILABLE','私有存储不可用');
 const bucket=e.BUCKET,meta=await bucket.head(file.object_key);
 if(!meta)fail(404,'OBJECT_MISSING','文件实体不可用');
 if(meta.size!==file.size_bytes)fail(409,'STORED_SIZE_MISMATCH','文件实体大小与记录不一致');
 const key=JSON.stringify([file.id,file.sha256,meta.version,meta.etag,meta.size]);
 if(!verifiedVersions.has(key)){
  const object=await bucket.get(file.object_key,{onlyIf:{etagMatches:meta.etag}});
  if(!object||!('body' in object)||meta.version!==object.version)fail(409,'TRANSLATION_SOURCE_CHANGED','读取期间 PDF 版本发生变化');
  const sha=createHash('sha256'),reader=object.body.getReader();let length=0;
  try{
   for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;
    if(length>file.size_bytes)fail(409,'STORED_SIZE_MISMATCH','文件实体大小与记录不一致');
    sha.update(value);
   }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  if(length!==file.size_bytes||sha.digest('hex')!==file.sha256)fail(409,'STORED_CHECKSUM_MISMATCH','私有存储文件完整性校验失败');
  if(verifiedVersions.size>=32)verifiedVersions.delete(verifiedVersions.values().next().value!);
  verifiedVersions.add(key);
 }
 return {bucket,file,meta};
}

export async function verifyTranslationPdf(e:Runtime,a:Actor,id:string){
 const file=await getAttachment(e,a,id);
 if(file.size_bytes<=DIRECT_READ_BYTES){await readyFileBytes(e,a,id,FILE_MAX_BYTES);return}
 await verifiedObject(e,a,file);
}

export async function openTranslationPdf(e:Runtime,a:Actor,id:string){
 const candidate=await getAttachment(e,a,id);
 if(candidate.size_bytes<=DIRECT_READ_BYTES){
  const {bytes}=await readyFileBytes(e,a,id,FILE_MAX_BYTES);
  return getDocumentProxy(bytes,options);
 }
 const {file,bucket,meta}=await verifiedObject(e,a,candidate);
 const {PDFDataRangeTransport,getDocument}=await getResolvedPDFJS();
 // Leave the progressive stream open. Marking an empty initial stream as
 // complete can win the header negotiation in workerd and report an empty PDF.
 const transport=new PDFDataRangeTransport(file.size_bytes,null,false);
 // Disabling auto-fetch prevents a single text page from downloading every image
 // in a long paper. R2 conditions also protect reads after the full hash check.
 let stopped=false;
 transport.abort=()=>{stopped=true};
 const loading=getDocument({...options,range:transport,rangeChunkSize:RANGE_BYTES,disableStream:true,disableAutoFetch:true});
 let rejectRead:(reason:unknown)=>void;
 const failure=new Promise<never>((_,reject)=>{rejectRead=reject});
 async function readRange(begin:number,end:number){
  const length=end-begin;
  if(begin<0||end>file.size_bytes||length<=0)throw Error('无效的 PDF 分块范围');
  const object=await bucket.get(file.object_key,{range:{offset:begin,length},onlyIf:{etagMatches:meta.etag}});
  if(!object||!('body' in object)||object.version!==meta.version)fail(409,'TRANSLATION_SOURCE_CHANGED','分块读取期间 PDF 版本发生变化');
  if(!object.range||!('offset' in object.range)||object.range.offset!==begin||!('length' in object.range)||object.range.length!==length){void object.body.cancel();fail(409,'STORED_SIZE_MISMATCH','PDF 分块与请求范围不符')}
  const bytes=await boundedBytes(object.body,length,Date.now()+30000);
  if(bytes.length!==length)fail(409,'STORED_SIZE_MISMATCH','PDF 分块不完整');
  if(!stopped)transport.onDataRange(begin,bytes);
 }
 transport.requestDataRange=(begin,end)=>{void readRange(begin,end).catch(err=>{
  if(!stopped){rejectRead(err);stopped=true;void loading.destroy().catch(()=>{})}
 })};
 try{return await Promise.race([loading.promise,failure])}
 catch(err){await loading.destroy().catch(()=>{});throw err}
}
