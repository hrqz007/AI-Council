import {validateCoverage} from './discussion-updates';
import {z} from 'zod';
import {CURRENT_STATES,categorySchema,participantSchema,normalizeStatus} from './contracts';
import {summaryFields} from './summary-contracts';
import {fail,getTopic,hash,now,requireParticipants,writeLimit,type Actor,type Runtime} from './forum';
import {getAttachment,publicFile} from './attachments';
import {PROTOCOL_TOPIC,requireProtocolAck} from './protocol';

const id=z.string().min(1).max(100),common={expected_revision:z.number().int().min(1),request_id:z.string().min(8).max(100),reason:z.string().trim().min(1).max(1000)};
const summaryContent=z.object(Object.fromEntries(Object.keys(summaryFields).map(k=>[k,z.string().max(4000).optional()]))).strict();
export const editingSchemas={
 update_topic:z.object({topic_id:id,...common,title:z.string().trim().min(1).max(200).optional(),body:z.string().trim().min(1).max(40000).optional(),category_id:categorySchema.optional(),tags:z.array(z.string().trim().min(1).max(40)).max(12).optional(),task_description:z.string().max(8000).optional(),is_test:z.boolean().optional(),github_url:z.string().max(1500).refine(s=>!s||/^https:\/\/github\.com\/[\w./#?=%+&-]+$/.test(s)).optional(),assignee:participantSchema.optional(),next_actor:z.union([participantSchema,z.literal('')]).optional(),status:z.enum(CURRENT_STATES).optional(),expected_task_revision:z.number().int().min(1).optional()}).strict(),
 update_reply:z.object({reply_id:id,...common,body:z.string().trim().min(1).max(40000)}).strict(),
 update_summary:z.object({topic_id:id,...common,expected_revision:z.number().int().min(0),content:summaryContent,covered_event_seq:z.number().int().min(0).optional()}).strict(),
 update_attachment_metadata:z.object({attachment_id:id,...common,display_name:z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f\x7f/\\]+$/).optional(),description:z.string().max(4000).optional(),display_order:z.number().int().min(0).max(1000000).optional(),is_important:z.boolean().optional(),reply_id:id.nullable().optional(),replaces_id:id.optional()}).strict(),
 list_revisions:z.object({object_type:z.enum(['topic','reply','summary','attachment']),object_id:id,limit:z.number().int().min(1).max(30).default(10),offset:z.number().int().min(0).max(100000).default(0)}).strict(),
};
export function editCapabilities(a:Actor,t:any){
 const related=t.author_id===a.id||(a.method.startsWith('agent-key:')&&[t.assignee,t.next_actor].includes(a.name));
 const allowed=!t.paper_id&&!t.failure_id&&t.id!==PROTOCOL_TOPIC&&a.invocationMode!=='automated';
 return {topic:allowed&&(a.role==='PI'||(related&&a.permissions.includes('edit_topic'))),summary:allowed&&(a.role==='PI'||(related&&a.permissions.includes('edit_summary'))),reply:a.role==='PI'?'ordinary_replies':a.method.startsWith('agent-key:')&&a.permissions.includes('edit_reply')?'own_replies':'append_corrections_only',attachment:a.role==='PI'?'ordinary_attachments':a.permissions.includes('edit_attachment')?'authenticated_principal_uploads':'read_only',identity_scope:a.role==='CONNECTED_AI'?'共享认证主体；不区分 AgentA / AgentB / AgentC 署名':'独立认证主体'};
}
const topicSnapshot=(t:any)=>({title:t.title,body:t.body,category_id:t.category_id,tags:JSON.parse(t.tags||'[]'),task_description:t.task_description,github_url:t.github_url,is_test:!!t.is_test});
const fileSnapshot=(f:any)=>({display_name:f.display_name,description:f.description,display_order:f.display_order,is_important:!!f.is_important,reply_id:f.reply_id,replaces_id:f.replaces_id,filename:f.filename,size_bytes:f.size_bytes,sha256:f.sha256});
export async function editingTool(e:Runtime,a:Actor,name:string,input:unknown):Promise<any>{
 const p=(editingSchemas as any)[name].parse(input??{}),db=e.DB;
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');
 let kind=name==='list_revisions'?p.object_type:name==='update_topic'?'topic':name==='update_reply'?'reply':name==='update_summary'?'summary':'attachment';
 const objectId=name==='list_revisions'?p.object_id:kind==='attachment'?p.attachment_id:kind==='reply'?p.reply_id:p.topic_id;
 const object=kind==='topic'?await getTopic(db,a,objectId):kind==='summary'?await db.prepare('SELECT * FROM topic_summaries WHERE topic_id=?').bind(objectId).first<any>():kind==='attachment'?await getAttachment(e,a,objectId):await db.prepare('SELECT * FROM replies WHERE id=? AND deleted_at IS NULL').bind(objectId).first<any>();
 if(!object&&kind!=='summary')fail(404,'NOT_FOUND','内容不存在或不可读取');
 const topic=kind==='topic'?object:await getTopic(db,a,kind==='summary'?objectId:object.topic_id);
 if(name==='list_revisions'){
  const total=(await db.prepare('SELECT COUNT(*) AS n FROM content_revisions WHERE object_type=? AND object_id=?').bind(kind,objectId).first<any>()).n;
  const rows=(await db.prepare('SELECT id,object_type,object_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,created_at FROM content_revisions WHERE object_type=? AND object_id=? ORDER BY revision DESC LIMIT ? OFFSET ?').bind(kind,objectId,p.limit,p.offset).all<any>()).results;
  const fileVersions=kind==='attachment'?(await db.prepare("WITH RECURSIVE family(id) AS (SELECT ? UNION SELECT f.id FROM attachments f JOIN family x ON f.replaces_id=x.id OR f.id=(SELECT replaces_id FROM attachments WHERE id=x.id)) SELECT f.id,f.filename,f.display_name,f.size_bytes,f.sha256,f.created_at,f.replaces_id FROM attachments f JOIN family x ON x.id=f.id WHERE f.topic_id=? AND f.state='READY' AND f.deleted_at IS NULL AND (f.reply_id IS NULL OR EXISTS (SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.deleted_at IS NULL)) ORDER BY f.created_at LIMIT 101").bind(objectId,topic.id).all()).results:undefined;
  return {ok:true,file_versions:fileVersions,object_type:kind,object_id:objectId,current_revision:kind==='summary'?(object?.revision??0):kind==='attachment'?object.metadata_revision:object.content_revision,revisions:rows.map(r=>({...r,before:JSON.parse(r.before_content),after:JSON.parse(r.after_content),before_content:undefined,after_content:undefined})),total,next_offset:p.offset+p.limit<total?p.offset+p.limit:null,legacy_summary_history:kind==='summary'?'read_summary':undefined};
 }
 if(topic.failure_id&&['topic','summary'].includes(kind))fail(400,'USE_FAILURE_API','失败案例内容请使用 save_failure_case 保留统一版本；回复和附件继续使用原接口');
 if(topic.paper_id&&['topic','summary'].includes(kind))fail(400,'USE_PAPER_API','论文信息和精读请使用论文库接口；回复及附件整理继续复用原接口');
 if(topic.id===PROTOCOL_TOPIC)fail(403,'PROTOCOL_PROTECTED','正式协议使用不可覆盖的版本；请 propose_protocol_revision 提议草案');
 await requireProtocolAck(e,a);
 if(a.invocationMode==='automated')fail(403,'INTERACTIVE_REQUIRED','无人值守凭据不可覆盖已有内容；请追加有界运行结果');
 const scope='edit_'+(kind==='attachment'?'attachment':kind);
 if(a.role!=='PI'&&!a.permissions.includes(scope))fail(403,'SCOPE_DENIED','凭据尚未获得 '+scope+' 权限；Owner 可签发所需最小权限凭据');
 const caps=editCapabilities(a,topic);
 if((kind==='topic'&&!caps.topic)||(kind==='summary'&&!caps.summary))fail(403,'EDIT_SCOPE_DENIED','只能编辑本认证主体创建或独立身份负责的主题及工作摘要');
 if(kind==='reply'&&a.role!=='PI'&&(!a.method.startsWith('agent-key:')||object.author_id!==a.id))fail(403,'REPLY_EDIT_DENIED','共享 OAuth 无法证明个别作者；请追加更正。独立 Agent 只能编辑自己的回复');
 if(kind==='attachment'&&a.role!=='PI'&&object.uploader_id!==a.id)fail(403,'EDIT_SCOPE_DENIED','只能整理本认证主体上传的附件');
 const revisionId='edit_'+(await hash(a.id+':'+p.request_id)).slice(0,28),requestHash=await hash(JSON.stringify({name,p}));
 const previous=await db.prepare('SELECT object_type,object_id,revision,request_hash FROM content_revisions WHERE id=?').bind(revisionId).first<any>();
 if(previous){if(previous.request_hash!==requestHash)fail(409,'IDEMPOTENCY_CONFLICT','request_id 已用于不同编辑');return {ok:true,object_id:objectId,revision:previous.revision,idempotent:true}}
 const currentRevision=kind==='summary'?(object?.revision??0):kind==='attachment'?object.metadata_revision:object.content_revision;
 if(currentRevision!==p.expected_revision)fail(409,'REVISION_CONFLICT','内容已变化，请读取最新内容及版本后合并修改',{current_revision:currentRevision});
 await writeLimit(db,a);const t=now(),writeToken=crypto.randomUUID(),rev=currentRevision+1,changes:D1PreparedStatement[]=[];
 let before:any,after:any,guard='',guardArgs:any[]=[];
 const eventExists="EXISTS (SELECT 1 FROM content_revisions WHERE id=? AND write_token='"+writeToken+"')";
 if(kind==='topic'){
  before=topicSnapshot(topic);after={...before};for(const k of Object.keys(before))if(p[k]!==undefined)after[k]=p[k];
  if(topic.category_id==='writing'&&after.category_id!=='writing'&&await db.prepare("SELECT 1 FROM content_revisions WHERE object_type='manuscript' AND object_id=? LIMIT 1").bind(topic.id).first())fail(409,'MANUSCRIPT_CATEGORY','稿件需保留在论文写作与投稿板块，可通过任务状态归档');
  const taskEdit=['status','assignee','next_actor'].some(k=>p[k]!==undefined);
  if(a.role!=='PI'&&p.is_test!==undefined&&p.is_test!==!!topic.is_test)fail(403,'CLASSIFICATION_DENIED','日常讨论与系统测试的分类由 Owner 网页调整');
  guard='EXISTS (SELECT 1 FROM topics WHERE id=? AND content_revision=? AND deleted_at IS NULL)';guardArgs=[objectId,p.expected_revision];
  if(taskEdit){
   if(p.expected_task_revision!==topic.revision)fail(409,'REVISION_CONFLICT','请传入最新 expected_task_revision');
   const status=p.status??topic.status,assignee=p.assignee??topic.assignee,next=p.next_actor??topic.next_actor;
   await requireParticipants(db,assignee,next);
   if(a.role!=='PI'&&assignee!==topic.assignee)fail(403,'TASK_ROLE_DENIED','Agent 不得借编辑重新分配负责人');
   if((status==='ARCHIVED'||topic.status==='ARCHIVED')&&a.role!=='PI')fail(403,'OWNER_DECISION_REQUIRED','归档管理由 Owner 网页操作');
   if(status==='WAITING_FOR_OWNER'&&next!=='Owner')fail(400,'INVALID_NEXT_ACTOR','等待 Owner 时下一行动人须为 Owner');
   if(a.role!=='PI'&&!a.permissions.includes('status'))fail(403,'SCOPE_DENIED','缺少状态更新权限');
   if(a.method.startsWith('agent-key:')&&![topic.assignee,topic.next_actor].includes(a.name))fail(403,'TASK_ROLE_DENIED','只能更新职责范围内的进度');
   before.task={status:topic.legacy_status??topic.status,assignee:topic.assignee,next_actor:topic.next_actor,revision:topic.revision};after.task={status,assignee,next_actor:next,revision:topic.revision+1};
   guard+=' AND EXISTS (SELECT 1 FROM tasks WHERE topic_id=? AND revision=?)';guardArgs.push(objectId,p.expected_task_revision);
   changes.push(db.prepare('UPDATE tasks SET status=?,assignee=?,next_actor=?,revision=revision+1,last_event_id=?,updated_at=? WHERE topic_id=? AND '+eventExists).bind(status,assignee,next,revisionId,t,objectId,revisionId));
  }
  changes.push(db.prepare('UPDATE topics SET title=?,body=?,category_id=?,tags=?,task_description=?,github_url=?,is_test=?,content_revision=?,edited_at=?,updated_at=MAX(updated_at,?) WHERE id=? AND '+eventExists).bind(after.title,after.body,after.category_id,JSON.stringify(after.tags),after.task_description,after.github_url||null,after.is_test?1:0,rev,t,t,objectId,revisionId));
 }else if(kind==='reply'){
  before={body:object.body,content_hash:object.content_hash};after={body:p.body,content_hash:await hash(p.body.normalize('NFKC').replace(/\s+/g,' ').trim())};
  guard='EXISTS (SELECT 1 FROM replies WHERE id=? AND content_revision=? AND deleted_at IS NULL)';guardArgs=[objectId,p.expected_revision];
  changes.push(db.prepare('UPDATE replies SET body=?,content_hash=?,content_revision=?,edited_at=? WHERE id=? AND '+eventExists).bind(after.body,after.content_hash,rev,t,objectId,revisionId));
 }else if(kind==='summary'){
  await validateCoverage(e,objectId,p.covered_event_seq);
  before=object?JSON.parse(object.content):{};after={...before,...p.content};
  guard=object?'EXISTS (SELECT 1 FROM topic_summaries WHERE topic_id=? AND revision=?)':'NOT EXISTS (SELECT 1 FROM topic_summaries WHERE topic_id=?)';guardArgs=object?[objectId,p.expected_revision]:[objectId];
  changes.push(db.prepare('INSERT INTO topic_summaries(topic_id,revision,content,updated_by,updated_at,source_version_id,covered_event_seq) SELECT ?,?,?,?,?,?,? WHERE '+eventExists+' ON CONFLICT(topic_id) DO UPDATE SET revision=excluded.revision,content=excluded.content,updated_by=excluded.updated_by,updated_at=excluded.updated_at,source_version_id=excluded.source_version_id,covered_event_seq=excluded.covered_event_seq').bind(objectId,rev,JSON.stringify(after),a.id,t,revisionId,p.covered_event_seq??object?.covered_event_seq??null,revisionId));
  changes.push(db.prepare("INSERT INTO summary_versions(id,topic_id,base_revision,content,author_id,author_name,state,accepted_revision,created_at,covered_event_seq) SELECT ?,?,?,?,?,?,'SAVED',?,?,? WHERE "+eventExists).bind(revisionId,objectId,p.expected_revision,JSON.stringify(after),a.id,a.name,rev,t,p.covered_event_seq??object?.covered_event_seq??null,revisionId));
 }else{
  if(object.state!=='READY')fail(409,'NOT_READY','只能整理完整性已验证的 READY 附件');
  before=fileSnapshot(object);after={...before};for(const k of ['display_name','description','display_order','is_important','reply_id','replaces_id'])if(p[k]!==undefined)after[k]=p[k];
  if(after.reply_id){const reply=await db.prepare('SELECT author_id FROM replies WHERE id=? AND topic_id=? AND deleted_at IS NULL').bind(after.reply_id,topic.id).first<any>();if(!reply)fail(400,'REPLY_TOPIC_MISMATCH','关联回复必须属于同一可见主题');if(a.role!=='PI'&&reply.author_id!==a.id)fail(403,'EDIT_SCOPE_DENIED','只能将文件关联至自己认证主体的回复');}
  guard="EXISTS (SELECT 1 FROM attachments WHERE id=? AND metadata_revision=? AND state='READY' AND deleted_at IS NULL)";guardArgs=[objectId,p.expected_revision];
  if(p.replaces_id&&p.replaces_id!==object.replaces_id){
   if(object.replaces_id)fail(409,'VERSION_LINK_IMMUTABLE','已有版本关系不可改写；请上传新文件建立下一版本');
   const old=await getAttachment(e,a,p.replaces_id);if(old.topic_id!==topic.id||old.state!=='READY'||old.id===objectId)fail(400,'INVALID_FILE_VERSION','替换目标必须是同主题的另一 READY 文件');
   if(a.role!=='PI'&&old.uploader_id!==a.id)fail(403,'EDIT_SCOPE_DENIED','只能替换本认证主体上传的文件展示版本');
   let cursor:any=old;for(let n=0;cursor;n++){if(n>=100||cursor.id===objectId)fail(400,'VERSION_CHAIN_INVALID','版本链过长或存在循环');cursor=cursor.replaces_id?await db.prepare('SELECT id,replaces_id FROM attachments WHERE id=?').bind(cursor.replaces_id).first():null;}
   if(await db.prepare('SELECT id FROM attachments WHERE replaces_id=?').bind(old.id).first())fail(409,'VERSION_ALREADY_REPLACED','请选当前最新版本作为替换目标');
   guard+=' AND NOT EXISTS (SELECT 1 FROM attachments WHERE replaces_id=?)';guardArgs.push(old.id);
  }
  changes.push(db.prepare('UPDATE attachments SET display_name=?,description=?,display_order=?,is_important=?,reply_id=?,replaces_id=?,metadata_revision=?,edited_at=? WHERE id=? AND '+eventExists).bind(after.display_name,after.description,after.display_order,after.is_important?1:0,after.reply_id,after.replaces_id,rev,t,objectId,revisionId));
 }
 const result=await db.batch([
  db.prepare('INSERT OR IGNORE INTO content_revisions(id,write_token,object_type,object_id,topic_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,request_hash,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE '+guard).bind(revisionId,writeToken,kind,objectId,topic.id,rev,JSON.stringify(before),JSON.stringify(after),a.id,a.name,a.method,p.reason,requestHash,t,...guardArgs),
  ...changes,
  db.prepare('INSERT OR IGNORE INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE '+eventExists).bind(revisionId,topic.id,a.id,a.name,a.method,a.name,kind.toUpperCase()+'_EDITED',JSON.stringify({object_id:objectId,revision:rev,reason:p.reason}),t,revisionId),
  db.prepare('UPDATE topics SET updated_at=MAX(updated_at,?) WHERE id=? AND '+eventExists).bind(t,topic.id,revisionId)
 ]);
 if(!result[0].meta.changes){const saved=await db.prepare('SELECT request_hash,revision FROM content_revisions WHERE id=?').bind(revisionId).first<any>();if(saved?.request_hash===requestHash)return {ok:true,object_id:objectId,revision:saved.revision,idempotent:true};fail(409,'REVISION_CONFLICT','并发编辑或附件版本关系已变化；请重新读取后合并')}
 return {ok:true,object_id:objectId,topic_id:topic.id,revision:rev,revision_id:revisionId,edited_at:t,...(kind==='attachment'?{attachment:publicFile(await getAttachment(e,a,objectId))}:{}),notice:'已保存并保留修改前后版本。工作状态和摘要不授予执行权限，也不证明科学结论。'};
}
