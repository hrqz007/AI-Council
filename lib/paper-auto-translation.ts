import {z} from 'zod';
import {audit,fail,ForumError,now,sameOrigin,type Actor,type Runtime} from './forum';
import {getPaper} from './papers';
import {OA_LIMITS,OA_AUTO_SEGMENTS} from './openai-translation-contracts';
import {openaiConfig} from './openai-translation-config';
import {automaticTranslationStep} from './openai-translation';
import {autoTranslationPolicy,autoTranslationNotice,uploadTranslationService,AUTO_TRANSLATION_SETTING,AUTO_TRANSLATION_POLICY} from './auto-translation-policy';

export const autoTranslationSchemas={
 auto_paper_translation_status:z.object({paper_id:z.string().min(1).max(100).optional(),offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(50).default(10)}).strict(),
 save_auto_paper_translation:z.object({expected_revision:z.number().int().min(0),enabled:z.boolean(),consent:z.literal(true)}).strict(),
};
const done=['COMPLETED','PARTIAL','FAILED','CANCELLED','EXPIRED','BLOCKED','EXISTING','SUPERSEDED','SKIPPED_CHINESE','NEEDS_OCR','LANGUAGE_REVIEW'];
const terminalSql=done.map(s=>"'"+s+"'").join(',');
const eligible="p.created_at>=? AND t.is_test=0 AND t.deleted_at IS NULL AND COALESCE(json_extract(c.data,'$.record_kind'),'UNKNOWN')!='INTERNAL_REPORT'";
const sourceFrom=' FROM papers p JOIN topics t ON t.id=p.thread_id LEFT JOIN paper_cards c ON c.id=p.id';
async function status(e:Runtime,a:Actor,p:any){
 const policy=await autoTranslationPolicy(e);
 let paperSource: {sha256:string|null; eligible:boolean}|null=null;
 if(p.paper_id){
  const paper=await getPaper(e,a,p.paper_id);
  const info=await e.DB.prepare("SELECT f.sha256,json_extract(c.data,'$.record_kind') AS kind FROM papers p LEFT JOIN paper_cards c ON c.id=p.id LEFT JOIN attachments f ON f.id=p.primary_pdf_id AND f.topic_id=p.thread_id AND f.state='READY' AND f.deleted_at IS NULL AND f.mime_type='application/pdf' WHERE p.id=?").bind(p.paper_id).first<any>();
  paperSource={sha256:info?.sha256??null,eligible:!!policy.enabled_since&&paper.created_at>=policy.enabled_since&&!paper.is_test&&info?.kind!=='INTERNAL_REPORT'};
 }
 const where=p.paper_id?' WHERE j.paper_id=?':'',values=p.paper_id?[p.paper_id]:[];
 const total=(await e.DB.prepare('SELECT COUNT(*) AS n FROM paper_auto_translations j'+where).bind(...values).first<any>()).n;
 const currentFirst=paperSource?.sha256?'(j.source_sha256=?) DESC,':'';
 const sortValues=paperSource?.sha256?[paperSource.sha256]:[];
 const rows=(await e.DB.prepare("SELECT j.id,j.paper_id,j.file_id,j.source_sha256,j.state,j.error_code,j.failures,j.run_id,j.policy_revision,j.created_at,j.updated_at,j.next_attempt_at,json_extract(p.metadata,'$.title_zh') AS title_zh,json_extract(p.metadata,'$.title') AS title,r.state AS run_state,r.batch_id,r.quote,r.encumbered_micro,(SELECT pt.id FROM paper_translation_jobs pt WHERE pt.paper_id=j.paper_id AND pt.source_sha256=j.source_sha256 AND pt.total_chunks>0 AND EXISTS(SELECT 1 FROM paper_translation_chunks ch WHERE ch.job_id=pt.id AND ch.document_id IS NOT NULL) AND (json_extract(pt.layout_json,'$._openai.run_id')=j.run_id OR j.state='EXISTING') ORDER BY pt.updated_at DESC,pt.id LIMIT 1) AS reader_job_id FROM paper_auto_translations j JOIN papers p ON p.id=j.paper_id LEFT JOIN openai_translation_runs r ON r.id=j.run_id"+where+' ORDER BY '+currentFirst+'j.created_at DESC,j.id LIMIT ? OFFSET ?').bind(...values,...sortValues,p.limit,p.offset).all<any>()).results;
 const counts=(await e.DB.prepare('SELECT state,COUNT(*) AS count FROM paper_auto_translations GROUP BY state').all<any>()).results;
 const waiting=policy.enabled_since?(await e.DB.prepare("SELECT COUNT(*) AS n"+sourceFrom+" WHERE "+eligible+" AND NOT EXISTS(SELECT 1 FROM attachments f WHERE f.id=p.primary_pdf_id AND f.topic_id=p.thread_id AND f.state='READY' AND f.deleted_at IS NULL AND f.mime_type='application/pdf')").bind(policy.enabled_since).first<any>()).n:0;
 // Expose pending work across all queue pages so the browser can stop making requests when idle.
 const activity=await e.DB.prepare(`SELECT COUNT(*) AS active,COUNT(CASE WHEN r.batch_id IS NULL THEN 1 END) AS before_submission
   FROM paper_auto_translations j LEFT JOIN openai_translation_runs r ON r.id=j.run_id
   WHERE j.state NOT IN (${terminalSql},'PAUSED') AND COALESCE(json_extract(r.config,'$.manually_paused'),0)=0
     AND (?=1 OR r.batch_id IS NOT NULL OR r.phase IN ('UPLOAD_UNKNOWN','UPLOAD_IN_FLIGHT','SUBMIT_UNKNOWN','SUBMIT_IN_FLIGHT'))
     ${p.paper_id?'AND j.paper_id=? AND j.source_sha256=?':''}`)
   .bind(policy.enabled?1:0,...(p.paper_id?[p.paper_id,paperSource?.sha256??'']:[])).first<{active:number;before_submission:number}>();
 const last=await e.DB.prepare("SELECT value FROM settings WHERE key='paper_auto_translation_heartbeat'").first<any>();
 return {ok:true,policy,paper_source:paperSource,activity,notice:autoTranslationNotice,waiting_for_source:waiting,counts,jobs:rows.map(x=>({...x,quote:x.quote?JSON.parse(x.quote):null,task_url:x.run_id?'/translation-workbench?translation_run='+x.run_id:null,paper_url:'/?view=papers&paper='+x.paper_id})),total,next_offset:p.offset+rows.length<total?p.offset+rows.length:null,last_tick:last?JSON.parse(last.value):null,execution:{driver:'UPLOAD_EVENT',recovery_driver:'SITE_REQUEST',external_program_endpoint_configured:/^[a-f0-9]{64}$/.test(e.FORUM_TRANSLATION_RECOVERY_TOKEN_SHA256??'')},limitations:{pdf_bytes:OA_LIMITS.pdf_bytes,pages:OA_LIMITS.pages,segments:OA_AUTO_SEGMENTS,characters:OA_LIMITS.characters,ocr:false}};
}
async function save(e:Runtime,a:Actor,p:any,req?:Request){
 if(a.role!=='PI'||!a.method.startsWith('sites-')||a.invocationMode==='automated'||!req)fail(403,'PI_REQUIRED','自动付费授权仅允许负责人从网页设置');sameOrigin(req);
 const old=await autoTranslationPolicy(e);if(old.revision!==p.expected_revision)fail(409,'REVISION_CONFLICT','自动翻译设置已更新，请刷新后再保存');
 const config=await openaiConfig(e);if(p.enabled&&(!config.enabled||!config.encrypted_key))fail(409,'OPENAI_NOT_CONFIGURED','请先配置并启用网站的 OpenAI API');
 const data={...old,revision:old.revision+1,enabled:p.enabled,enabled_since:old.enabled_since||(p.enabled?now():null),authorized_by:a.id,updated_at:now(),model:'gpt-6-luna',mode:'BATCH',policy:AUTO_TRANSLATION_POLICY,budget_mode:'QUOTED_RESERVATION'};
 const changed=old.revision?await e.DB.prepare("UPDATE settings SET value=? WHERE key=? AND json_extract(value,'$.revision')=?").bind(JSON.stringify(data),AUTO_TRANSLATION_SETTING,old.revision).run():await e.DB.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)').bind(AUTO_TRANSLATION_SETTING,JSON.stringify(data)).run();
 if(!changed.meta.changes)fail(409,'REVISION_CONFLICT','另一窗口已保存设置，未覆盖');
 await audit(e.DB,a,'AUTO_TRANSLATION_POLICY_UPDATED',JSON.stringify(data));
 return status(e,a,{offset:0,limit:10});
}
// Both the upload wake and the independent recovery consumer use the same
// durable claim. Only existing job IDs are considered. Cancellation or pause
// can stop a new submission without abandoning a previously submitted batch.
async function advanceDueJobs(e:Runtime,max:number,jobId?:string){
 const a=uploadTranslationService;
 const started=Date.now(),processed:any[]=[];
 const dueQuery="SELECT j.id FROM paper_auto_translations j LEFT JOIN openai_translation_runs r ON r.id=j.run_id WHERE "+
  (jobId?"j.id=? AND ":"")+"j.state NOT IN ("+terminalSql+") AND j.next_attempt_at<=? AND (j.lock_until IS NULL OR j.lock_until<=?) "+
  "AND COALESCE(json_extract(r.config,'$.manually_paused'),0)=0 AND (?=1 OR r.batch_id IS NOT NULL OR r.phase IN ('UPLOAD_UNKNOWN','UPLOAD_IN_FLIGHT','SUBMIT_UNKNOWN','SUBMIT_IN_FLIGHT')) "+
  "ORDER BY j.next_attempt_at,j.updated_at,j.id LIMIT 1";
 async function dueArgs(){
  const [policy,config]=await Promise.all([autoTranslationPolicy(e),openaiConfig(e)]);
  const at=Date.now();
  return [...(jobId?[jobId]:[]),at,at,policy.enabled&&config.enabled?1:0];
 }
 for(let step=0;step<max&&Date.now()-started<18000;step++){
  const token=crypto.randomUUID();
  const row=await e.DB.prepare("UPDATE paper_auto_translations SET lock_token=?,lock_until=? WHERE id=("+dueQuery+") RETURNING *")
    .bind(token,Date.now()+180000,...await dueArgs()).first<any>();
  if(!row)break;
  try{
   if(processed.length===0){
    await e.DB.prepare('INSERT OR IGNORE INTO users(id,name,role,created_at) VALUES (?,?,?,?)')
      .bind(a.id,a.name,a.role,now()).run();
   }
   const v=await automaticTranslationStep(e,a,row.id);let next=Date.now();
   const waitingForBatch=v.run?.batch_id&&!['completed','failed','expired','cancelled'].includes(v.run.remote_state);
   if(waitingForBatch||['UPLOAD_UNKNOWN','SUBMIT_UNKNOWN'].includes(v.run?.phase))next+=300000;
   if(v.run?.error_code)next+=300000;
   const state=v.disposition??(v.existing?'EXISTING':v.run?.error_code==='AUTO_SOURCE_CHANGED'&&!v.run?.batch_id?'SUPERSEDED':v.run?.state??row.state);
   await e.DB.prepare('UPDATE paper_auto_translations SET state=?,error_code=?,failures=0,next_attempt_at=?,updated_at=? WHERE id=? AND lock_token=?').bind(state,v.run?.error_code??null,next,now(),row.id,token).run();
   processed.push({id:row.id,state,run_id:v.run?.id??null,error_code:v.run?.error_code??null});
  }catch(error){
   const code=error instanceof ForumError?error.code:'AUTO_OPERATION_UNCONFIRMED',transient=['BATCH_CONCURRENCY_LIMIT','OPENAI_NOT_CONFIGURED','AUTO_TRANSLATION_DISABLED','FILE_READ_TIMEOUT','STORAGE_UNAVAILABLE'].includes(code),failures=transient?row.failures:row.failures+1;
   const blocked=!transient&&(error instanceof ForumError||failures>=3),state=code==='AUTO_SOURCE_CHANGED'?'SUPERSEDED':blocked?'BLOCKED':row.state;
   await e.DB.prepare('UPDATE paper_auto_translations SET state=?,error_code=?,failures=?,next_attempt_at=?,updated_at=? WHERE id=? AND lock_token=?').bind(state,code,failures,Date.now()+300000,now(),row.id,token).run();
   await audit(e.DB,a,'AUTO_TRANSLATION_STEP_DEFERRED',JSON.stringify({job_id:row.id,code,state,incident_id:token}));processed.push({id:row.id,state,error_code:code});
  }finally{await e.DB.prepare('UPDATE paper_auto_translations SET lock_token=NULL,lock_until=NULL WHERE id=? AND lock_token=?').bind(row.id,token).run()}
 }
 const due=processed.length>0&&!!await e.DB.prepare(dueQuery).bind(...await dueArgs()).first();
 const heartbeat={at:now(),actor_id:a.id,discovered:0,steps:processed.length,has_immediate_work:due};
 if(processed.length>0){
  await e.DB.prepare("INSERT INTO settings(key,value) VALUES ('paper_auto_translation_heartbeat',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(heartbeat)).run();
 }
 return {ok:true,...heartbeat,processed,next_step:due?'继续推进已登记且到期的任务；本轮最多再调用20次。':'没有到期的已登记任务，结束本轮。',notice:'只读取已有任务队列。提交前核对持续授权；已发送的批次按原批号回收。'};
}
export async function advanceAutoTranslationJob(e:Runtime,jobId:string){
 return advanceDueJobs(e,8,jobId);
}
export async function recoverTranslationQueue(e:Runtime,maxSteps=8){
 // A cheap read on an idle site. Only registered jobs are eligible for this
 // service; no paper discovery and no model-based executor are involved.
 const due=await e.DB.prepare("SELECT 1 FROM paper_auto_translations WHERE state NOT IN ("+terminalSql+") AND next_attempt_at<=? AND (lock_until IS NULL OR lock_until<=?) LIMIT 1")
   .bind(Date.now(),Date.now()).first();
 if(!due)return {ok:true,steps:0,has_immediate_work:false};
 const result=await advanceDueJobs(e,Math.max(1,Math.min(8,maxSteps)));
 return {ok:true,steps:result.steps,has_immediate_work:result.has_immediate_work};
}
export async function autoTranslationAction(e:Runtime,a:Actor,name:string,input:unknown,req?:Request){
 if(!a.permissions.includes('read')||a.testOnly)fail(403,'SCOPE_DENIED','无自动翻译访问权限');if(req)sameOrigin(req);
 if(!Object.hasOwn(autoTranslationSchemas,name))fail(410,'AUTO_EXECUTOR_RETIRED','此入口仅提供查询与负责人设置');
 const p=(autoTranslationSchemas as any)[name].parse(input??{});
 if(name==='auto_paper_translation_status')return status(e,a,p);
 return save(e,a,p,req);
}
