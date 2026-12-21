// Browser driver for free preparation and already confirmed translation. Recovery reads durable
// server state; it never recreates a run, resubmits a failed unit or changes its model.
const finished=new Set(['COMPLETED','PARTIAL','FAILED','EXPIRED','CANCELLED']);
const fatalRead=new Set(['AUTH_REQUIRED','INVALID_CREDENTIAL','NOT_OWNER','NOT_MEMBER','PI_REQUIRED','SCOPE_DENIED','ORIGIN_REJECTED','TRANSLATION_SOURCE_CHANGED','TRANSLATION_NOT_FOUND','INVALID_INPUT','UNKNOWN_ACTION','ACTUAL_USAGE_EXCEEDS_BUDGET','TRANSLATION_SEGMENT_LIMIT','SOURCE_EMPTY','SELECTION_SOURCE_MISMATCH','SELECTION_SINGLE_PAGE','BLOCK_NOT_FOUND','PAPER_FILE_MISMATCH','STORED_CHECKSUM_MISMATCH','STORED_SIZE_MISMATCH','OBJECT_MISSING','ATTACHMENT_NOT_FOUND','RETRY_NOT_CONFIRMED']);
const recoverableRunErrors=new Set(['OPENAI_OPERATION_UNCONFIRMED','OPENAI_TRANSPORT_UNKNOWN','OPENAI_TIMEOUT_UNKNOWN','OPENAI_INVALID_RESPONSE_UNKNOWN','OPENAI_RESULT_TRANSFER_INTERRUPTED','SUBMISSION_UNKNOWN_NO_MATCH','SOURCE_UNRESOLVED','OUTPUT_INVALID_TRANSLATION','OUTPUT_SUSPECT_OMISSION','OUTPUT_ALIGNMENT_MISMATCH','OUTPUT_INVALID_JSON','OUTPUT_INCOMPLETE','OUTPUT_REFUSED_OR_EMPTY','QUALITY_NUMERIC_OR_FORMULA']);
export function canDriveTranslation(run:any){return !!run&&!run.config?.automatic_job_id&&!run.execution?.manually_paused&&!finished.has(run.state)&&run.state!=='QUOTED'&&(run.state==='PREPARING'||run.execution?.auto_continue===true)&&(!run.error_code||recoverableRunErrors.has(run.error_code))}
type Dependencies={call:(action:string,input:any)=>Promise<any>;update:(value:any)=>void;notice:(text:string)=>void;wait?:(ms:number)=>Promise<void>;now?:()=>number;timeoutMs?:number};
function delay(ms:number,signal:AbortSignal){return new Promise<void>(resolve=>{if(signal.aborted)return resolve();const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve()},timer=setTimeout(done,ms);signal.addEventListener('abort',done,{once:true})})}
function deadline<T>(promise:Promise<T>,ms:number,signal:AbortSignal){
 let timer:ReturnType<typeof setTimeout>,abort:()=>void;
 return Promise.race([promise,new Promise<T>((_,reject)=>{
  abort=()=>reject(Object.assign(new Error('本窗口已停止等待'),{name:'AbortError'}));
  if(signal.aborted){abort();return}
  signal.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>reject(new Error('请求暂未确认')),ms);
 })]).finally(()=>{clearTimeout(timer!);signal.removeEventListener('abort',abort!)});
}
export async function continueTranslation(runId:string,deps:Dependencies,signal:AbortSignal){
 const wait=deps.wait??((ms:number)=>delay(ms,signal)),clock=deps.now??Date.now;let interruptions=0,snapshot:any=null;
 const accept=(v:any)=>{if(v?.run?.id!==runId)throw Object.assign(new Error('任务ID不匹配'),{code:'TRANSLATION_NOT_FOUND'});deps.update(v);return v};
 while(!signal.aborted){
  try{
   // A successful mutation already returns the latest durable state. Reuse it
   // instead of paying another HTTP/database round trip for every paragraph.
   // Recovery, busy leases and cooldowns always read before another mutation.
   const saved=snapshot,v=saved??await deadline(deps.call('openai_translation_read',{run_id:runId}),deps.timeoutMs??65000,signal);snapshot=null;
   if(signal.aborted)return;if(!saved)accept(v);if(signal.aborted)return;
   if(finished.has(v.run.state)){if(v.run.error_code)deps.notice(v.run.error_message||v.run.error_code);return}
   if(v.run.state==='QUOTED'){deps.notice('原文提取与估费已完成，请核对范围和预算后开始翻译。');return}
   if(v.run.execution?.manually_paused)return;
   if(v.run.state==='PREPARING'){
    const progress=v.run.preparation;deps.notice('正在自动提取原文'+(progress?'（'+progress.processed_pages+' / '+progress.total_pages+' 页）':'')+'；识别失败的页记录后跳过，无需点击继续。');
    const next=await deadline(deps.call('openai_translation_prepare',{run_id:runId}),deps.timeoutMs??65000,signal);
    if(signal.aborted)return;accept(next);snapshot=next;interruptions=0;await wait(50);continue;
   }
   if(!v.run.execution?.auto_continue)return;
   if(v.run.error_code&&!recoverableRunErrors.has(v.run.error_code)){deps.notice(v.run.error_message||v.run.error_code);return}
   if(v.run.error_code){deps.notice('服务暂时中断，正在核对原任务并自动接续；不会重发结果未知的段落。');await wait(5000);if(signal.aborted)return}
   if(v.run.busy){deps.notice('当前组仍在服务端处理，正在等待保存；不会重复发送。');await wait(2000);continue}
   const remaining=(v.run.execution?.next_attempt_at??0)-clock();
   if(remaining>0){deps.notice('服务暂时繁忙，约 '+Math.ceil(remaining/1000)+' 秒后自动处理下一段。');await wait(Math.min(remaining,10000));continue}
   deps.notice('自动推进中'+(v.run.execution?.parallelism_cap>1?'（最多 '+v.run.execution.parallelism_cap+' 段并行）':'')+'：疑难段记录后跳过；连接中断后先核对原任务。');
   const next=await deadline(deps.call('openai_translation_advance',{run_id:runId}),deps.timeoutMs??65000,signal);
   if(signal.aborted)return;accept(next);interruptions=0;
   if(finished.has(next.run.state)){deps.notice(next.counts?.failed||next.counts?.unknown||next.counts?.blocked?'本轮已处理结束，待核段落单独保留，未计入完成。':'所选段落已保存。');return}
   if(next.run.execution?.manually_paused||next.run.error_code&&!recoverableRunErrors.has(next.run.error_code)){deps.notice(next.run.error_message||'已暂停自动推进。');return}
   // Batch state needs a fresh remote sync; immediate state can advance directly.
   if(!next.run.batch_id)snapshot=next;
   await wait(next.run.batch_id?15000:50);
  }catch(error:any){
   snapshot=null;
   if(signal.aborted)return;
   if(fatalRead.has(error?.code)||[401,403].includes(error?.status))throw error;
   interruptions++;const backoff=Math.min(30000,1000*2**Math.min(interruptions,5));
   deps.notice('连接暂时中断，'+Math.ceil(backoff/1000)+' 秒后自动回读原任务；不会直接重发刚才的模型请求。');
   await wait(backoff);
  }
 }
}
