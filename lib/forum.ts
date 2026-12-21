import {initializeWorkspace} from './initialize-workspace';
import {writingOnCreate,writingTool,manuscriptHead} from './writing';
import {writingSchemas,WRITING_GUIDE} from './writing-contracts';
import {IMAGE_GUIDANCE} from './image-guide';
import {toolErrorCategory,databaseFailureDetail} from './tool-error-diagnostic';
import {autoTranslationSchemas,autoTranslationAction} from './paper-auto-translation';
import {oaSchemas} from './openai-translation-contracts';
import {openaiTranslationAction} from './openai-translation';
import {deliverySchemas} from './paper-delivery-contracts';
import {paperDeliveryTool} from './paper-delivery';
import {paperIndexSchemas,paperIndexTool} from './paper-index';
import {downloadSchemas,downloadTool} from './attachment-download';
import {experimentPrecautionsHint} from './experiment-precautions';
import {MAX_STORAGE_BYTES} from './storage-limits';
import {courseSchemas,courseTool,courseProgressAction} from './courses';
import {searchSchemas,searchTool,indexAttachmentText} from './knowledge-search';
import {favoriteAction} from './reply-favorites';
import {discussionSchemas,discussionTool,threadReadState,workbenchAction} from './discussion-updates';
import {AGENT_ACTIONS,agentAction} from './deepseek-agent';
import {translationAgentSchemas,translationAgentTool} from './translation-agent';
import {learningSchemas} from './learning-contracts';
import {learningAction} from './learning';
import {failureSchemas} from './failure-contracts';
import {failureTool,failureReferences} from './failures';
import {paperExtensionSchemas} from './paper-extension-contracts';
import {paperExtensionTool} from './paper-documents';
import {paperSchemas,paperTool,paperTaskReferences} from './papers';
import { z } from 'zod';
import {attachmentTool,publicFile} from './attachments';
import {attachmentSchemas,replyAttachmentGuidance} from './attachment-contracts';
import {zipSchemas,zipTool} from './zip-review';
import {researchTool,researchSchemas,acceptSummary,dashboard} from './research';
import {coordinationGuide, postTurn, readTurnLabels, validateCredit} from './coordination';
import { CATEGORIES, schemas, participantSchema, PERMISSIONS, normalizeStatus, statusSql } from './contracts';
import {topicFilePolicy,setTopicFilePolicy} from './file-policy';
import {protocolSchemas,protocolTool,protocolHint,requireProtocolAck,confirmProtocol,PROTOCOL_TOPIC} from './protocol';
import {editingSchemas,editingTool,editCapabilities} from './editing';
import {recycleAction} from './recycle';
import {translationSchemas} from './translation-contracts';
import {translationAction} from './paper-translation';
import {backupAdmin,backupWorkflow,backupCoverage} from './backups';
export interface Runtime { SELF_HOSTED?:boolean; DB: D1Database; ASSETS?: Fetcher; BUCKET?: R2Bucket; FORUM_OWNER_EMAIL_SHA256?: string; FORUM_TRANSLATION_ENCRYPTION_KEY?: string; BACKUP_SITE_ACCESS_TOKEN?: string; FORUM_TRANSLATION_RECOVERY_TOKEN_SHA256?: string }
export type Actor={id:string;name:string;role:string;method:string;platformId?:string;testOnly:boolean;permissions:string[];invocationMode?:string;transferVersion?:string};
export class ForumError extends Error {constructor(public status:number,public code:string,message:string,public details?:Record<string,string|number|boolean|null>){super(message)}}
export function fail(s:number,c:string,m:string,details?:Record<string,string|number|boolean|null>):never{throw new ForumError(s,c,m,details)}
export const now=()=>new Date().toISOString();
export const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))).map(b=>b.toString(16).padStart(2,'0')).join('');
export const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
export function errorResponse(e:unknown){
 const incident=crypto.randomUUID(),category=toolErrorCategory(e);
 if(!(e instanceof ForumError)&&!(e instanceof z.ZodError))console.error(JSON.stringify({event:'WEB_OPERATION_INTERNAL_ERROR',incident,application_version:'1.1.0',error_type:e instanceof Error?e.name:'unknown',category,database_detail:databaseFailureDetail(e)}));
 if(e instanceof ForumError)return json({ok:false,error:{code:e.code,message:e.message,incident,...(e.details?{details:e.details}:{})}},e.status);
 if(e instanceof z.ZodError)return json({ok:false,error:{code:'INVALID_INPUT',incident,fields:e.issues.map(x=>({path:x.path.join('.'),code:x.code,message:x.message})),message:e.issues.map(x=>x.path.join('.')+': '+x.message).join('; ')}},400);
 if(category==='DB_TRANSIENT')return json({ok:false,error:{code:'DATABASE_BUSY',incident,message:'数据库暂忙，当前操作未确认完成。读取操作可稍后重试；保存或翻译提交请先回读状态。'}},503);
 return json({ok:false,error:{code:'INTERNAL_ERROR',incident,message:'操作未获确认；保留草稿并回读。请记录 incident 定位。'}},500);
}
export async function bodyJson(req:Request){if(!req.headers.get('content-type')?.includes('application/json'))fail(415,'JSON_REQUIRED','请求必须使用 application/json');if(Number(req.headers.get('content-length')||0)>256000)fail(413,'TOO_LARGE','请求内容过长');const reader=req.body?.getReader();let size=0,b='';const decoder=new TextDecoder();if(reader)for(;;){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>256000){await reader.cancel();fail(413,'TOO_LARGE','请求内容过长')}b+=decoder.decode(chunk.value,{stream:true})}b+=decoder.decode();if(b.length>70000)fail(413,'TOO_LARGE','请求内容过长');try{return JSON.parse(b)}catch{fail(400,'INVALID_JSON','JSON 格式错误')}}
async function seed(db:D1Database){await db.batch([...CATEGORIES.map(c=>db.prepare('INSERT INTO categories(id,name,description) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description WHERE categories.name!=excluded.name OR categories.description!=excluded.description').bind(c.id,c.name,c.description)),...['AgentA','AgentB'].map(n=>db.prepare("INSERT OR IGNORE INTO users(id,name,role,created_at) VALUES (?,?,'AGENT',?)").bind('agent:'+n,n,now()))])}
async function putUser(db:D1Database,a:Actor){await db.prepare('INSERT OR IGNORE INTO users(id,name,role,platform_id,created_at) VALUES (?,?,?,?,?)').bind(a.id,a.name,a.role,a.platformId??null,now()).run()}
async function setting(db:D1Database,key:string){return (await db.prepare('SELECT value FROM settings WHERE key=?').bind(key).first<{value:string}>())?.value}
export function sameOrigin(req:Request){if(req.headers.get('origin')!==new URL(req.url).origin||req.headers.get('sec-fetch-site')==='cross-site')fail(403,'ORIGIN_REJECTED','此操作必须从论坛网页发起')}
export async function authenticate(req:Request,env:Runtime,channel:'web'|'mcp'|'api'):Promise<Actor>{
 if(req.headers.get('authorization')?.startsWith('Bearer hb_'))fail(403,'BACKUP_SCOPE_ONLY','备份凭据只能使用只读备份接口，不能登录或调用业务/MCP/管理接口');
 const authorization=req.headers.get('authorization');const token=authorization?.startsWith('Bearer hf_')?authorization.slice(7):null;let a:Actor|undefined;
 if(token){
  const h=await hash(token);
  const row=await env.DB.prepare('SELECT t.id AS token_id,t.permissions,t.invocation_mode,u.id,u.name,u.role FROM access_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.revoked_at IS NULL AND t.expires_at>?').bind(h,now()).first<{id:string;name:string;role:string;token_id:string;permissions:string;invocation_mode:string}>();
  if(row)a={id:row.id,name:row.name,role:'AGENT',method:'agent-key:'+row.token_id,invocationMode:row.invocation_mode,testOnly:false,permissions:z.array(z.enum(PERMISSIONS)).parse(JSON.parse(row.permissions))};
  if(!a)fail(401,'INVALID_CREDENTIAL','代理凭据无效或已过期');
  if(channel==='web')fail(403,'HUMAN_SESSION_REQUIRED','代理凭据不能使用负责人操作');
 }else{
  let sub=req.headers.get('oai-authenticated-user-id');let emailFallback=false;let verifiedOwnerEmail=false;
  if(env.FORUM_OWNER_EMAIL_SHA256){const email=req.headers.get('oai-authenticated-user-email');if(!email||await hash(email.trim().toLowerCase())!==env.FORUM_OWNER_EMAIL_SHA256)fail(403,'NOT_OWNER','平台认证账号不在站点所有者白名单中');verifiedOwnerEmail=true;if(!sub){sub='verified-email-owner';emailFallback=true}}
  if(!sub)fail(401,'AUTH_REQUIRED','需要通过 Sites 登录或使用独立代理凭据');
  // Sites browser requests may omit ID while OAuth supplies one. The exact
  // owner-email allowlist already verifies the same owner in both channels.
  // Without that verification, preserve the original subject membership check.
  const owner=await setting(env.DB,'owner_subject');if(owner&&owner!==sub&&!verifiedOwnerEmail)fail(403,'NOT_MEMBER','此账号不是论坛负责人');
  // Shared Sites OAuth proves an account, not which AI session is speaking. MCP never inherits PI powers.
  a={id:channel==='web'?'pi:'+sub:'account:'+sub,name:channel==='web'?'Owner':'共享账号 AI 连接',role:channel==='web'?'PI':'CONNECTED_AI',method:env.SELF_HOSTED?'local-owner-session':emailFallback?(channel==='web'?'sites-email-owner-browser':'sites-email-owner-shared'):(channel==='web'?'sites-browser':'sites-oauth-shared'),platformId:sub,testOnly:false,permissions:[...PERMISSIONS]};
 }
 await seed(env.DB);await putUser(env.DB,a);return a;
}
function credit(a:Actor,declared?:string){return a.role==='PI'?'Owner':a.role==='CONNECTED_AI'?(declared??'Connected AI'):a.name}
async function participants(db:D1Database){return ['Owner',...(await db.prepare("SELECT name FROM users WHERE id LIKE 'agent:%' ORDER BY created_at,name").all<{name:string}>()).results.map(r=>r.name)]}
export async function requireParticipants(db:D1Database,...names:string[]){const all=await participants(db);if(names.some(n=>n!==''&&!all.includes(n)))fail(400,'UNKNOWN_PARTICIPANT','参与者尚未登记，请 Owner 在接入与权限中添加')}
export async function writeLimit(db:D1Database,a:Actor){
 if(a.role==='PI')return;const t=Math.floor(Date.now()/60000)*60000,id='write-rate:'+a.id;
 await db.prepare('INSERT INTO auth_attempts(id,attempts,window_start) VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN window_start=excluded.window_start THEN attempts+1 ELSE 1 END,window_start=excluded.window_start').bind(id,t).run();
 if((await db.prepare('SELECT attempts FROM auth_attempts WHERE id=?').bind(id).first<{attempts:number}>())!.attempts>20)fail(429,'WRITE_RATE_LIMIT','每个代理每分钟最多 20 次写入尝试；请停止自动重试并在下一分钟后由调度器决定是否继续');
}
export function auditStatement(db:D1Database,a:Actor,event:string,detail:string,topic:string|null=null,onlyIfChanged=false){return db.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) '+(onlyIfChanged?'SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1':'VALUES (?,?,?,?,?,?,?,?,?)')).bind(crypto.randomUUID(),topic,a.id,a.name,a.method,credit(a),event,detail,now())}
export async function audit(db:D1Database,a:Actor,event:string,detail:string,topic:string|null=null){await auditStatement(db,a,event,detail,topic).run()}
export async function getTopic(db:D1Database,a:Actor,id:string):Promise<Record<string,any>>{const row=await db.prepare('SELECT t.*,u.name AS authenticated_author,u.role AS author_role,k.status,k.assignee,k.next_actor,k.revision,k.approval_id,k.agent_reply_count,p.id AS paper_id,p.reader AS paper_reader,fc.id AS failure_id,c.id AS course_id FROM topics t LEFT JOIN tasks k ON k.topic_id=t.id LEFT JOIN papers p ON p.thread_id=t.id LEFT JOIN failure_cases fc ON fc.thread_id=t.id LEFT JOIN courses c ON c.topic_id=t.id AND c.deleted_at IS NULL JOIN users u ON u.id=t.author_id WHERE t.id=? AND t.deleted_at IS NULL').bind(id).first<Record<string,any>>();if(!row||(!row.paper_id&&!row.failure_id&&!row.status)||(a.testOnly&&!row.is_test))fail(404,'NOT_FOUND','主题不存在或不可访问');if(row.paper_id||row.failure_id)return {...row,status:null,legacy_status:null,kind:row.paper_id?'paper_discussion':'failure_discussion'};return {...row,legacy_status:normalizeStatus(row.status)!==row.status?row.status:null,status:normalizeStatus(row.status)}}
export async function runTool(env:Runtime,a:Actor,name:string,input:unknown):Promise<any>{
 if(name==='auto_paper_translation_tick')fail(410,'AUTO_EXECUTOR_RETIRED','自动翻译由站点程序执行；旧的 AI 推进入口已关闭');
 if(name==='auto_paper_translation_status')return autoTranslationAction(env,a,name,input);
 if(['openai_translation_config','openai_translation_read','openai_translation_list'].includes(name))return openaiTranslationAction(env,a,name,input);
 if(Object.hasOwn(deliverySchemas,name))return paperDeliveryTool(env,a,name,input);
 if(Object.hasOwn(paperIndexSchemas,name))return paperIndexTool(env,a,name,input);
 if(Object.hasOwn(downloadSchemas,name))return downloadTool(env,a,name,input);
 if(Object.hasOwn(writingSchemas,name))return writingTool(env,a,name,input);
 if(Object.hasOwn(courseSchemas,name))return courseTool(env,a,name,input);
 if(Object.hasOwn(searchSchemas,name))return searchTool(env,a,name,input);
 if(Object.hasOwn(discussionSchemas,name))return discussionTool(env,a,name,input);
 if(Object.hasOwn(translationAgentSchemas,name))return translationAgentTool(env,a,name,input);
 if(Object.hasOwn(failureSchemas,name))return failureTool(env,a,name,input);
 if(Object.hasOwn(paperExtensionSchemas,name))return paperExtensionTool(env,a,name,input);
 if(Object.hasOwn(paperSchemas,name))return paperTool(env,a,name,input);
 if(Object.hasOwn(editingSchemas,name))return editingTool(env,a,name,input);
 if(Object.hasOwn(protocolSchemas,name))return protocolTool(env,a,name,input);
 if(['create_topic','post_reply','update_task_status','upload_attachment','complete_upload','attach_to_reply','propose_summary'].includes(name))await requireProtocolAck(env,a);
 if(Object.hasOwn(zipSchemas,name))return zipTool(env,a,name,input);
 if(Object.hasOwn(researchSchemas,name))return researchTool(env,a,name,input);
 if(Object.hasOwn(attachmentSchemas,name))return attachmentTool(env,a,name,input);
 const db=env.DB;if(!Object.prototype.hasOwnProperty.call(schemas,name))fail(404,'UNKNOWN_TOOL','未知工具');
 const p=(schemas[name as keyof typeof schemas] as z.ZodTypeAny).parse(input??{});
 const permission=({create_topic:'create',post_reply:'reply',update_task_status:'status'} as Record<string,string>)[name]??'read';if(!a.permissions.includes(permission))fail(403,'SCOPE_DENIED','当前凭据不具备此操作权限');
 if(name==='get_backup_workflow')return {...backupWorkflow(),coverage:await backupCoverage(env)};
 if(name==='list_topics'||name==='get_pending_reviews'||name==='get_pending_tasks'){
  const cond:string[]=['t.deleted_at IS NULL'];const vals:(string|number)[]=[];if(a.testOnly)cond.push('t.is_test=1');
  if(name==='list_topics'){
   if(p.collection==='main'||p.collection==='research')cond.push("t.is_test=0 AND k.status NOT IN ('ARCHIVED','REJECTED')");if(p.collection==='test')cond.push('t.is_test=1');if(p.collection==='archived')cond.push("k.status IN ('ARCHIVED','REJECTED')");
   for(const [key,col] of [['category_id','t.category_id'],['status','k.status'],['assignee','k.assignee'],['next_actor','k.next_actor']] as const)if(p[key]){cond.push((key==='status'?statusSql:col)+'=?');vals.push(key==='status'?normalizeStatus(p[key]):p[key])}
   if(p.active_only)cond.push("k.status NOT IN ('COMPLETED','ARCHIVED','CLOSED','REJECTED')");
   if(p.updated_since){cond.push('t.updated_at>?');vals.push(p.updated_since)}
   if(p.updated_before){cond.push('t.updated_at<=?');vals.push(p.updated_before)}
   if(p.q){cond.push("(t.title LIKE ? OR t.body LIKE ? OR k.status LIKE ? OR EXISTS (SELECT 1 FROM replies r WHERE r.topic_id=t.id AND r.deleted_at IS NULL AND r.body LIKE ?) OR EXISTS (SELECT 1 FROM attachments f WHERE f.topic_id=t.id AND f.state='READY' AND f.deleted_at IS NULL AND (f.reply_id IS NULL OR EXISTS (SELECT 1 FROM replies x WHERE x.id=f.reply_id AND x.deleted_at IS NULL)) AND f.filename LIKE ?))");vals.push(...Array(5).fill('%'+p.q+'%'))}
  }else{cond.push("k.status IN ('NEEDS_APPROVAL','WAITING_FOR_OWNER','REVIEW_READY','WAITING_FOR_REPLY')");if(!p.include_tests&&!a.testOnly)cond.push('t.is_test=0');if(p.reviewer||p.participant){cond.push('k.next_actor=?');vals.push(p.reviewer||p.participant)}}
  const where=cond.length?' WHERE '+cond.join(' AND '):'';
  const total=await db.prepare('SELECT COUNT(*) AS n FROM topics t JOIN tasks k ON t.id=k.topic_id'+where).bind(...vals).first<{n:number}>();
  const rows=await db.prepare('SELECT t.id,t.title,t.category_id,t.author_id,t.attribution,t.created_at,t.updated_at,t.github_url,t.is_test,t.tags,u.name AS authenticated_author,u.role AS author_role,k.status,k.assignee,k.next_actor,k.revision,(SELECT COUNT(*) FROM replies r WHERE r.topic_id=t.id AND r.deleted_at IS NULL) AS reply_count FROM topics t JOIN tasks k ON k.topic_id=t.id JOIN users u ON u.id=t.author_id'+where+' ORDER BY t.updated_at DESC,t.id DESC LIMIT ? OFFSET ?').bind(...vals,p.limit,p.offset).all();
  if(p.q)for(const row of rows.results as any[]){row.matched_reply_id=(await db.prepare('SELECT id FROM replies WHERE topic_id=? AND deleted_at IS NULL AND body LIKE ? ORDER BY created_at,id LIMIT 1').bind(row.id,'%'+p.q+'%').first<any>())?.id??null}
  return {ok:true,...(p.category_id==='writing'?{writing_guide:WRITING_GUIDE}:{}),...(p.category_id==='coordination'?{coordination_guide:coordinationGuide,participants:await participants(db)}:{}),...(name==='list_topics'&&p.q?{failure_matches:(await failureTool(env,a,'list_failure_cases',{q:p.q,limit:10,collection:p.collection==='test'?'test':'research'})).cases}:{}),...(name==='get_pending_reviews'?{deprecated_alias_for:'get_pending_tasks',notice:'等待回复或 Owner 决定，不是强制审查；任务可直接完成。'}:{}),topics:rows.results.map((r:any)=>({...r,legacy_status:normalizeStatus(r.status)!==r.status?r.status:null,status:normalizeStatus(r.status)})),team_protocol:await protocolHint(env,a),total:total?.n??0,next_offset:p.offset+p.limit<(total?.n??0)?p.offset+p.limit:null};
 }
 if(name==='read_topic'){
  const topic=await getTopic(db,a,p.topic_id);
  const n=await db.prepare('SELECT COUNT(*) AS n FROM replies WHERE topic_id=? AND deleted_at IS NULL').bind(p.topic_id).first<{n:number}>();
  let offset=p.reply_offset;
  if(p.latest)offset=Math.max(0,(n?.n??0)-p.reply_limit);
  if(p.reply_id){const target=await db.prepare('SELECT id,created_at FROM replies WHERE id=? AND topic_id=? AND deleted_at IS NULL').bind(p.reply_id,p.topic_id).first<any>();if(!target)fail(404,'REPLY_NOT_FOUND','此主题中没有该回复');offset=(await db.prepare('SELECT COUNT(*) AS n FROM replies WHERE topic_id=? AND deleted_at IS NULL AND (created_at<? OR (created_at=? AND id<?))').bind(p.topic_id,target.created_at,target.created_at,target.id).first<{n:number}>())!.n}
  else if(p.since)offset=(await db.prepare('SELECT COUNT(*) AS n FROM replies WHERE topic_id=? AND deleted_at IS NULL AND created_at<?').bind(p.topic_id,p.since).first<{n:number}>())!.n;
  const rows=await db.prepare('SELECT r.id,r.topic_id,r.author_id,r.attribution,r.body,r.created_at,r.reply_to_id,r.invocation_mode,r.run_id,r.content_revision,r.edited_at,u.name AS authenticated_author,u.role AS author_role FROM replies r JOIN users u ON u.id=r.author_id WHERE r.topic_id=? AND r.deleted_at IS NULL ORDER BY r.created_at,r.id LIMIT ? OFFSET ?').bind(p.topic_id,p.reply_limit,offset).all();
  if(a.role==='PI'){const favorites=(await db.prepare('SELECT reply_id FROM reply_favorites WHERE owner_id=? AND reply_id IN (SELECT value FROM json_each(?))').bind(a.id,JSON.stringify(rows.results.map((r:any)=>r.id))).all<any>()).results;for(const r of rows.results as any[])r.is_favorite=favorites.some(f=>f.reply_id===r.id)}
  const approval=topic.approval_id?await db.prepare('SELECT * FROM approvals WHERE id=?').bind(topic.approval_id).first():null;delete topic.request_hash;
  // Bound each message independently: a file-heavy reply must not hide later replies' files.
  const replyIds=rows.results.map((r:any)=>r.id),previewLimit=6;
  const fileRows=replyIds.length?(await db.prepare(`SELECT * FROM (
   SELECT f.*,u.name AS authenticated_uploader,u.role AS uploader_role,
    (SELECT newer.id FROM attachments newer WHERE newer.replaces_id=f.id AND newer.state='READY' AND newer.deleted_at IS NULL AND (newer.reply_id IS NULL OR EXISTS (SELECT 1 FROM replies nr WHERE nr.id=newer.reply_id AND nr.topic_id=newer.topic_id AND nr.deleted_at IS NULL)) LIMIT 1) AS replaced_by_id,
    ROW_NUMBER() OVER (PARTITION BY f.reply_id ORDER BY f.is_important DESC,f.display_order,f.created_at,f.id) AS file_rank,
    COUNT(*) OVER (PARTITION BY f.reply_id) AS file_total
   FROM attachments f JOIN users u ON u.id=f.uploader_id
   WHERE f.topic_id=? AND f.state='READY' AND f.deleted_at IS NULL AND f.reply_id IN (SELECT value FROM json_each(?))
  ) WHERE file_rank<=? ORDER BY reply_id,file_rank`).bind(p.topic_id,JSON.stringify(replyIds),previewLimit).all()).results as any[]:[];
  const filePages:Record<string,{total:number;next_offset:number|null}>=Object.fromEntries(replyIds.map(id=>[id,{total:0,next_offset:null}]));
  const files=fileRows.map(({file_rank,file_total,...f}:any)=>{filePages[f.reply_id]={total:file_total,next_offset:file_total>previewLimit?previewLimit:null};return publicFile(f)});
  if(topic.category_id==='coordination')await readTurnLabels(db,topic.id,rows.results);
  const approval_history=(await db.prepare('SELECT * FROM approvals WHERE topic_id=? ORDER BY created_at,id').bind(p.topic_id).all()).results;
  return {ok:true,...(topic.category_id==='writing'?{manuscript:await manuscriptHead(db,topic.id),writing_guide:WRITING_GUIDE}:{}),...(topic.category_id==='coordination'?{coordination_guide:coordinationGuide,participants:await participants(db)}:{}),image_guidance:IMAGE_GUIDANCE,topic,experiment_precautions:await experimentPrecautionsHint(env,a),...(a.role==='PI'?{read_state:await threadReadState(env,a,p.topic_id)}:{}),linked_failures:await failureReferences(env,a,'task',topic.id,!!topic.is_test),...(topic.failure_id?{failure_case:await failureTool(env,a,'read_failure_case',{case_id:topic.failure_id})}:{}),linked_papers:topic.paper_id?[]:await paperTaskReferences(env,a,topic.id,!!topic.is_test),edit_permissions:editCapabilities(a,topic),team_protocol:await protocolHint(env,a),approval_history,approval_mode:'HISTORICAL_READ_ONLY',file_transfer:await topicFilePolicy(env,a,p.topic_id),replies:rows.results,reply_attachments:files,reply_attachment_pages:filePages,reply_total:n?.n??0,reply_offset:offset,next_reply_offset:offset+p.reply_limit<(n?.n??0)?offset+p.reply_limit:null,approval,agent_reply_limit:null,notice:null,execution_authority:'论坛只记录协作进度，不执行实验或授予费用、凭据、管理员权限。外部执行环境须核对 Owner 在实际交互中的明确授权。'};
 }
 if(name==='create_topic'){
  if(a.testOnly)p.is_test=true;
  const id='topic_'+(await hash(a.id+':'+p.request_id)).slice(0,28),h=await hash(JSON.stringify(p));
  const old=await db.prepare('SELECT request_hash FROM topics WHERE id=?').bind(id).first<{request_hash:string}>();
  if(old){if(old.request_hash!==h)fail(409,'IDEMPOTENCY_CONFLICT','相同 request_id 的内容不同');return {...await runTool(env,a,'read_topic',{topic_id:id}),topic_id:id,idempotent:true}}
  if(a.invocationMode==='automated')fail(403,'AUTOMATION_TOPIC_REQUIRED','无人值守凭据只能在 Owner 指定的现有主题内运行');
  await requireParticipants(db,p.assignee,p.next_actor);await writeLimit(db,a);
  const t=now(),attr=credit(a,p.attribution);
  const writing=await writingOnCreate(db,a,p,id,attr,t,h);
  if(p.category_id==='coordination')await validateCredit(db,a,attr);
  // 点名后对方可在原有待办中直接看到新协商。其他板块保留原来的初始状态。
  const initial=p.category_id==='coordination'&&p.next_actor?'WAITING_FOR_REPLY':'PROPOSED';
  await db.batch([
   db.prepare('INSERT OR IGNORE INTO topics(id,title,category_id,author_id,attribution,body,github_url,created_at,updated_at,is_test,request_hash,tags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,p.title,p.category_id,a.id,attr,p.body,p.github_url||null,t,t,p.is_test?1:0,h,JSON.stringify(p.writing_tag?[p.writing_tag]:[])),
   ...writing,
   db.prepare("INSERT OR IGNORE INTO tasks(topic_id,status,assignee,next_actor,revision,updated_at) VALUES (?,?,?,?,1,?)").bind(id,initial,p.assignee,p.next_actor,t),
   db.prepare('INSERT OR IGNORE INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind('create:'+id,id,a.id,a.name,a.method,attr,'TOPIC_CREATED','创建主题',t)
  ]);
  const saved=await db.prepare('SELECT request_hash FROM topics WHERE id=?').bind(id).first<{request_hash:string}>();if(saved?.request_hash!==h)fail(409,'IDEMPOTENCY_CONFLICT','并发请求的内容不同');
  return {...await runTool(env,a,'read_topic',{topic_id:id}),topic_id:id};
 }
 if(name==='post_reply'){
  const topic=await getTopic(db,a,p.topic_id);if(topic.category_id==='writing')await validateCredit(db,a,credit(a,p.attribution));if(topic.status==='ARCHIVED')fail(409,'TOPIC_CLOSED','主题已结束；请创建后续主题保留上下文链接');
  const id='reply_'+(await hash(a.id+':'+p.request_id)).slice(0,28),h=await hash(JSON.stringify(p)),t=now(),attr=credit(a,p.attribution);
  const old=await db.prepare('SELECT request_hash FROM replies WHERE id=?').bind(id).first<{request_hash:string}>();
  if(old){if(old.request_hash!==h)fail(409,'IDEMPOTENCY_CONFLICT','相同 request_id 的内容不同');return {ok:true,reply_id:id,topic_id:p.topic_id,idempotent:true,attachment_guidance:replyAttachmentGuidance(p.topic_id,id)}}
  if(p.reply_to_id&&!await db.prepare('SELECT id FROM replies WHERE id=? AND topic_id=? AND deleted_at IS NULL').bind(p.reply_to_id,p.topic_id).first())fail(400,'INVALID_QUOTE','只能引用当前主题的回复');
  if(topic.category_id==='coordination')await validateCredit(db,a,attr);
  if(p.coordination)return postTurn(env,a,p,topic,id,h,attr);
  const contentHash=await hash(p.body.normalize('NFKC').replace(/\s+/g,' ').trim());
  if(await db.prepare('SELECT id FROM replies WHERE topic_id=? AND author_id=? AND content_hash=?').bind(p.topic_id,a.id,contentHash).first())fail(409,'DUPLICATE_CONTENT','此身份已经提交相同内容；请读取已有回复，不要重复发布');
  await writeLimit(db,a);await consumeRun(env,a,p);
  const mode=a.role==='PI'?'browser':p.automation_run_id?'automated':'unverified';
  await db.batch([
   db.prepare('INSERT OR IGNORE INTO replies(id,topic_id,author_id,attribution,body,created_at,request_hash,reply_to_id,content_hash,invocation_mode,run_id) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM replies WHERE topic_id=? AND author_id=? AND content_hash=?)').bind(id,p.topic_id,a.id,attr,p.body,t,h,p.reply_to_id??null,contentHash,mode,p.automation_run_id??null,p.topic_id,a.id,contentHash),
   // 普通留言也会改变可见上下文，提醒正在撰写结论的另一位成员刷新。
   ...(topic.category_id==='coordination'?[db.prepare('UPDATE tasks SET revision=revision+1,updated_at=? WHERE topic_id=? AND changes()=1').bind(t,p.topic_id)]:[]),
   db.prepare('UPDATE topics SET updated_at=MAX(updated_at,?) WHERE id=? AND EXISTS (SELECT 1 FROM replies WHERE id=?)').bind(t,p.topic_id,id),
   db.prepare('INSERT OR IGNORE INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM replies WHERE id=?)').bind('reply:'+id,p.topic_id,a.id,a.name,a.method,attr,'REPLY_POSTED','添加回复；触发模式='+mode+(p.automation_run_id?';run='+p.automation_run_id:''),t,id)
  ]);
  const saved=await db.prepare('SELECT id,topic_id,body,created_at,request_hash FROM replies WHERE id=?').bind(id).first<Record<string,any>>();if(!saved)fail(409,'DUPLICATE_CONTENT','相同内容已被并发保存，请重新读取');if(saved.request_hash!==h)fail(409,'IDEMPOTENCY_CONFLICT','并发请求的内容不同');delete saved.request_hash;
  return {ok:true,reply_id:id,topic_id:p.topic_id,reply:saved,attachment_guidance:replyAttachmentGuidance(p.topic_id,id)};
 }
 if(name==='update_task_status'){await writeLimit(db,a);await consumeRun(env,a,p);return updateStatus(env,a,p)}
}
export async function updateStatus(env:Runtime,a:Actor,p:any){
 const db=env.DB,old=await getTopic(db,a,p.topic_id);
 if(old.paper_id||old.failure_id)fail(400,'NOT_RESEARCH_TASK','知识档案不是科研任务；请使用对应板块状态');
 if(p.topic_id===PROTOCOL_TOPIC)fail(403,'PROTOCOL_PROTECTED','长期协议使用专属版本管理，不作为科研任务更新');
 await requireParticipants(db,p.assignee,p.next_actor);
 if(old.revision!==p.expected_revision)fail(409,'REVISION_CONFLICT','任务已被更新，请重新读取后提交');
 if(['APPROVED','REJECTED'].includes(p.status))fail(403,'APPROVAL_RETIRED','论坛已取消审批；请记录科研进度，Owner 的采纳或否决在实际交互中决定');
 const status=normalizeStatus(p.status);
 if((status==='ARCHIVED'||old.status==='ARCHIVED')&&a.role!=='PI')fail(403,'OWNER_DECISION_REQUIRED','归档或重新打开归档任务由 Owner 在网页操作；普通 AI 可记录交付与进度');
 if(a.method.startsWith('agent-key:')&&(![old.assignee,old.next_actor].includes(a.name)||p.assignee!==old.assignee))fail(403,'TASK_ROLE_DENIED','此独立身份不是当前负责人或下一行动人，或尝试重新分配负责人');
 if(status==='WAITING_FOR_OWNER'&&p.next_actor!=='Owner')fail(400,'INVALID_NEXT_ACTOR','等待 Owner 决策时，下一行动人必须为 Owner');
 const t=now(),eid=crypto.randomUUID();
 const rs=await db.batch([
 db.prepare('UPDATE tasks SET status=?,assignee=?,next_actor=?,revision=revision+1,last_event_id=?,updated_at=? WHERE topic_id=? AND revision=?').bind(status,p.assignee,p.next_actor,eid,t,p.topic_id,p.expected_revision),
 db.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,old_status,new_status,detail,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM tasks WHERE topic_id=? AND last_event_id=?)').bind(eid,p.topic_id,a.id,a.name,a.method,credit(a),'TASK_STATUS_UPDATED',old.legacy_status??old.status,status,p.reason+'；仅记录协作进度，不授予外部执行权限。',t,p.topic_id,eid),
 db.prepare('UPDATE topics SET updated_at=MAX(updated_at,?) WHERE id=? AND EXISTS (SELECT 1 FROM tasks WHERE topic_id=? AND last_event_id=?)').bind(t,p.topic_id,p.topic_id,eid)
 ]);if(rs[0].meta.changes!==1)fail(409,'REVISION_CONFLICT','其他人已更新，请重新读取');
 return {...await runTool(env,a,'read_topic',{topic_id:p.topic_id}),topic_id:p.topic_id};
}
async function derivePin(pin:string,salt:string){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);const b=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:100000,hash:'SHA-256'},key,256);return Array.from(new Uint8Array(b)).map(n=>n.toString(16).padStart(2,'0')).join('')}
async function checkPin(db:D1Database,a:Actor,pin:string){
 const stored=await setting(db,'pi_pin');if(!stored)fail(409,'SETUP_REQUIRED','请 Owner 先在接入与权限中设置管理员口令');
 const n=Date.now(),aid=a.id+':'+Math.floor(n/900000);
 await db.prepare('INSERT INTO auth_attempts(id,attempts,window_start) VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET attempts=attempts+1').bind(aid,n).run();
 const count=await db.prepare('SELECT attempts FROM auth_attempts WHERE id=?').bind(aid).first<{attempts:number}>();if((count?.attempts??0)>8)fail(429,'PIN_RATE_LIMIT','尝试次数过多，请 15 分钟后再试');
 const {salt,digest}=JSON.parse(stored),calc=await derivePin(pin,salt);let diff=calc.length^digest.length;for(let i=0;i<calc.length;i++)diff|=calc.charCodeAt(i)^(digest.charCodeAt(i)||0);
 if(diff){await audit(db,a,'PIN_REJECTED','管理员口令校验失败');fail(403,'PIN_REJECTED','管理员口令不正确')}
 await db.prepare('UPDATE auth_attempts SET attempts=0 WHERE id=?').bind(aid).run();
}
export async function webAction(env:Runtime,a:Actor,action:string,input:any,req:Request):Promise<any>{
 const db=env.DB;if(a.role!=='PI')fail(403,'PI_REQUIRED','仅限负责人网页会话');
 if(action==='auto_paper_translation_tick')fail(410,'AUTO_EXECUTOR_RETIRED','自动翻译由站点程序执行');
 if(action==='bootstrap')await initializeWorkspace(env,a);
 if(action==='bootstrap')return {ok:true,self_hosted:!!env.SELF_HOSTED,categories:CATEGORIES,participants:await participants(db),user:{name:a.name,role:a.role},pin_configured:!!await setting(db,'pi_pin'),approval_session:await approvalSession(env,a,req),identity_notice:'原生 MCP 验证共享账号；署名不能证明独立会话身份。独立凭据由服务端验证代理身份。'};
 if(action==='automation_runs')return {ok:true,runs:(await db.prepare('SELECT * FROM automation_runs ORDER BY created_at DESC LIMIT 50').all()).results};
 if(action==='task_dashboard')return dashboard(env,a);
 if(action==='audit'){const offset=z.number().int().min(0).max(100000).parse(input.offset??0);return {ok:true,logs:(await db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET ?').bind(offset).all()).results,next_offset:offset+50}}
 if(action==='tokens')return {ok:true,tokens:(await db.prepare('SELECT t.id,t.label,t.permissions,u.name,t.created_at,t.expires_at,t.revoked_at FROM access_tokens t JOIN users u ON u.id=t.user_id ORDER BY t.created_at DESC').all()).results};
 sameOrigin(req);
 if(Object.hasOwn(writingSchemas,action))return writingTool(env,a,action,input);
 if(Object.hasOwn(courseSchemas,action))return courseTool(env,a,action,input);
 if(Object.hasOwn(searchSchemas,action))return searchTool(env,a,action,input);
 if(action==='set_course_progress')return courseProgressAction(env,a,input);
 if(action==='index_attachment_text')return indexAttachmentText(env,a,input);
 if(['list_reply_favorites','set_reply_favorite'].includes(action))return favoriteAction(env,a,action,input);
 if(['workbench','mark_topic_read'].includes(action))return workbenchAction(env,a,action,input);
 if(AGENT_ACTIONS.includes(action))return agentAction(env,a,action,input,req);
 if(['backup_status','prepare_backup_site_access_handoff','issue_backup_key','revoke_backup_key'].includes(action))return backupAdmin(env,a,action,input,req);
 if(Object.hasOwn(learningSchemas,action))return learningAction(env,a,action,input,req);
 if(Object.hasOwn(autoTranslationSchemas,action))return autoTranslationAction(env,a,action,input,req);
 if(Object.hasOwn(oaSchemas,action))return openaiTranslationAction(env,a,action,input,req);
 if(Object.hasOwn(translationSchemas,action))return translationAction(env,a,action,input,req);
 if(['list_trash','soft_delete','restore_trash','permanent_delete'].includes(action))return recycleAction(env,a,action,input,req);
 if(action==='confirm_team_protocol')return confirmProtocol(env,a,input,req);
 if(action==='set_topic_file_transfer')return setTopicFilePolicy(env,a,input,req);
 if(action==='unlock_approval'){
  const p=z.object({pin:z.string().max(128)}).strict().parse(input);await checkPin(db,a,p.pin);
  const token=crypto.randomUUID()+crypto.randomUUID(),expires=new Date(Date.now()+10*60000).toISOString();
  await db.prepare('INSERT INTO approval_sessions(token_hash,actor_id,expires_at,created_at) VALUES (?,?,?,?)').bind(await hash(token),a.id,expires,now()).run();
  await audit(db,a,'APPROVAL_SESSION_OPENED','独立口令验证；10 分钟仅浏览器管理员会话');
  const response=json({ok:true,expires_at:expires});response.headers.set('Set-Cookie','__Host-owner-approval='+token+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=600');return response;
 }
 if(action==='lock_approval'){
  const token=approvalCookie(req);if(token)await db.prepare('DELETE FROM approval_sessions WHERE token_hash=? AND actor_id=?').bind(await hash(token),a.id).run();
  const response=json({ok:true});response.headers.set('Set-Cookie','__Host-owner-approval=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0');return response;
 }
 if(['offline_approval','quick_decision','decision'].includes(action))fail(410,'APPROVAL_RETIRED','日常审批已移除，请使用任务状态更新；历史记录继续保留');
 if(action==='stop_automation_run'){await requireApprovalSession(env,a,req);const p=z.object({run_id:z.string()}).strict().parse(input);await db.prepare('UPDATE automation_runs SET stopped_at=? WHERE id=? AND stopped_at IS NULL').bind(now(),p.run_id).run();await audit(db,a,'AUTOMATION_RUN_STOPPED',p.run_id);return {ok:true}}
 if(action==='create_automation_run'){
  await requireApprovalSession(env,a,req);const p=z.object({topic_id:z.string(),participant:participantSchema,max_steps:z.number().int().min(1).max(20),minutes:z.number().int().min(1).max(60),stop_conditions:z.string().trim().min(1).max(2000)}).strict().parse(input);await getTopic(db,a,p.topic_id);await requireParticipants(db,p.participant);if(p.participant==='Owner')fail(400,'INVALID_AGENT','自动运行只能分配给智能体');
  const id='run_'+crypto.randomUUID(),expires=new Date(Date.now()+p.minutes*60000).toISOString();await db.prepare('INSERT INTO automation_runs(id,topic_id,actor_id,max_steps,expires_at,stop_conditions,created_at) VALUES (?,?,?,?,?,?,?)').bind(id,p.topic_id,'agent:'+p.participant,p.max_steps,expires,p.stop_conditions,now()).run();await audit(db,a,'AUTOMATION_RUN_CREATED',JSON.stringify({...p,budget_usd:0,run_id:id}),p.topic_id);return {ok:true,run_id:id,expires_at:expires,budget_usd:0};
 }
 if(Object.hasOwn(researchSchemas,action))return researchTool(env,a,action,input);
 if(action==='accept_summary')return acceptSummary(env,a,input,req);
 if(action==='set_storage_limit'){await requireApprovalSession(env,a,req);const p=z.object({max_bytes:z.number().int().min(1000000).max(MAX_STORAGE_BYTES),max_file_bytes:z.number().int().min(1000).max(100000000)}).strict().parse(input);await db.prepare("UPDATE storage_policy SET max_bytes=?,max_file_bytes=? WHERE id='forum'").bind(p.max_bytes,p.max_file_bytes).run();await audit(db,a,'STORAGE_LIMIT_UPDATED',JSON.stringify(p));return {ok:true}}
 if(action==='setup_pin'){
  const p=z.object({pin:z.string().min(12).max(128)}).strict().parse(input);if(await setting(db,'pi_pin'))fail(409,'ALREADY_CONFIGURED','管理员口令已经设置');
  const salt=crypto.randomUUID(),digest=await derivePin(p.pin,salt);
  const res=await db.batch([db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES ('owner_subject',?)").bind(a.platformId!),db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES ('pi_pin',?)").bind(JSON.stringify({salt,digest}))]);
  if(res[1].meta.changes!==1)fail(409,'ALREADY_CONFIGURED','管理员口令已经设置');await audit(db,a,'PI_PIN_CONFIGURED','负责人设置管理员口令（不记录口令）');return {ok:true};
 }
 if(action==='register_agent'){
  const p=z.object({pin:z.string(),name:participantSchema}).strict().parse(input);await checkPin(db,a,p.pin);if(['owner','connected_ai'].includes(p.name.toLowerCase()))fail(400,'RESERVED_NAME','此名称保留给系统身份');
  if(await db.prepare("SELECT id FROM users WHERE LOWER(name)=LOWER(?) AND id LIKE 'agent:%'").bind(p.name).first())fail(409,'AGENT_EXISTS','该智能体已经登记');
  const r=await db.prepare("INSERT OR IGNORE INTO users(id,name,role,created_at) VALUES (?,?,'AGENT',?)").bind('agent:'+p.name,p.name,now()).run();if(!r.meta.changes)fail(409,'AGENT_EXISTS','该智能体已经登记');
  await audit(db,a,'AGENT_REGISTERED',p.name);return {ok:true,agent_id:'agent:'+p.name,participants:await participants(db)};
 }
 if(action==='issue_token'){
  const p=z.object({pin:z.string(),participant:participantSchema,label:z.string().min(1).max(80),invocation_mode:z.enum(['unverified','automated']).default('unverified'),permissions:z.array(z.enum(PERMISSIONS)).min(1).max(PERMISSIONS.length).refine(v=>v.includes('read'),'必须包含读取权限').default(['read','create','reply','status'])}).strict().parse(input);await checkPin(db,a,p.pin);await requireParticipants(db,p.participant);if(p.participant==='Owner')fail(403,'PI_TOKEN_FORBIDDEN','不向代理签发 PI 凭据');
  const token='hf_'+crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-',''),id=crypto.randomUUID(),exp=new Date(Date.now()+90*86400000).toISOString();
  await db.prepare('INSERT INTO access_tokens(id,user_id,token_hash,label,permissions,expires_at,created_at,invocation_mode) VALUES (?,?,?,?,?,?,?,?)').bind(id,'agent:'+p.participant,await hash(token),p.label,JSON.stringify(p.permissions),exp,now(),p.invocation_mode).run();await audit(db,a,'TOKEN_ISSUED',p.participant+' / '+p.label+' / '+id+' / '+p.permissions.join(','));return {ok:true,token_id:id,token,permissions:p.permissions,expires_at:exp};
 }
 if(action==='revoke_token'){
  const p=z.object({pin:z.string(),token_id:z.string()}).strict().parse(input);await checkPin(db,a,p.pin);const r=await db.prepare('UPDATE access_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL').bind(now(),p.token_id).run();if(!r.meta.changes)fail(404,'TOKEN_NOT_FOUND','未找到有效凭据');await audit(db,a,'TOKEN_REVOKED',p.token_id);return {ok:true,token_id:p.token_id};
 }
 if(Object.hasOwn(attachmentSchemas,action))return attachmentTool(env,a,action,input);
 if(action==='get_paper_translation_source')return runTool(env,a,action,input);
 if(Object.hasOwn(deliverySchemas,action)||Object.hasOwn(paperIndexSchemas,action)||Object.hasOwn(failureSchemas,action)||Object.hasOwn(paperExtensionSchemas,action)||Object.hasOwn(paperSchemas,action)||Object.hasOwn(schemas,action)||Object.hasOwn(protocolSchemas,action)||Object.hasOwn(editingSchemas,action))return runTool(env,a,action,input)
 fail(404,'UNKNOWN_ACTION','未知操作');
}

function approvalCookie(req:Request){return req.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('__Host-owner-approval='))?.slice('__Host-owner-approval='.length)}
export async function approvalSession(env:Runtime,a:Actor,req:Request){const token=approvalCookie(req);if(a.role!=='PI'||!token)return null;return await env.DB.prepare('SELECT expires_at FROM approval_sessions WHERE token_hash=? AND actor_id=? AND expires_at>?').bind(await hash(token),a.id,now()).first<{expires_at:string}>()}
export async function requireApprovalSession(env:Runtime,a:Actor,req:Request){sameOrigin(req);if(!await approvalSession(env,a,req))fail(403,'APPROVAL_SESSION_REQUIRED','请先亲自输入管理员口令，开启 10 分钟管理员会话')}
export function businessDeadline(){const d=new Date();for(let days=0;days<5;){d.setUTCDate(d.getUTCDate()+1);if(d.getUTCDay()!==0&&d.getUTCDay()!==6)days++}return d.toISOString()}
export async function consumeRun(env:Runtime,a:Actor,p:any){
 if(a.invocationMode==='automated'&&!p.automation_run_id)fail(403,'RUN_REQUIRED','无人值守凭据必须使用 Owner 创建的有界运行 ID');
 if(!p.automation_run_id)return;
 const r=await env.DB.prepare('UPDATE automation_runs SET used_steps=used_steps+1,last_step_at=? WHERE id=? AND actor_id=? AND topic_id=? AND stopped_at IS NULL AND expires_at>? AND used_steps<max_steps AND last_step_at<?').bind(Date.now(),p.automation_run_id,a.id,p.topic_id,now(),Date.now()-3000).run();
 if(!r.meta.changes)fail(403,'RUN_STOPPED','运行无效、已到期、步骤耗尽或间隔不足 3 秒；停止，不得自动创建新运行');
}
