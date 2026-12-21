import {fail,getTopic,hash,now,writeLimit,auditStatement,requireParticipants,type Actor,type Runtime} from './forum';
import {validateCredit} from './coordination';
import {requireProtocolAck} from './protocol';
import {editCapabilities} from './editing';
import {likeLiteral} from './paper-search';
import {writingSchemas,entrySchemas,initialHead,WRITING_GUIDE,ACTION_NAMES,isOpenIssue,type Profile} from './writing-contracts';

// One revision stream per manuscript. The compact head is the current index.
// Entries are append-only; attachments remain in the private R2 store. Sealed
// reports have a separate object type and never enter a public head or event.
const stream="object_type='manuscript' AND object_id=?";
const columns='id,revision,after_content,actor_name,auth_method,created_at';
const insert='INSERT OR IGNORE INTO content_revisions(id,write_token,object_type,object_id,topic_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,request_hash,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ';
const unpack=(row:any)=>{
 const {head,kind,by,data}=JSON.parse(row.after_content);
 return {head,entry:{id:row.id,revision:row.revision,kind,by,data,authenticated_author:row.actor_name,shared:row.auth_method.startsWith('sites-')&&!row.auth_method.endsWith('browser'),created_at:row.created_at}};
};
const compact=(row:any)=>row?{...JSON.parse(row.after_content).head,revision:row.revision}:null;
export async function manuscriptHead(db:D1Database,id:string){
 return compact(await db.prepare('SELECT revision,after_content FROM content_revisions WHERE '+stream+' ORDER BY revision DESC LIMIT 1').bind(id).first());
}
const ids=(list:string[])=>JSON.stringify([...new Set(list)]);
async function projects(db:D1Database,scope:number,p:Profile,id:string,strict=false){
 if(!p.project_ids.length)return [];
 const rows=(await db.prepare("SELECT t.id,t.title,t.category_id FROM topics t JOIN tasks k ON k.topic_id=t.id WHERE t.id IN (SELECT value FROM json_each(?)) AND t.id!=? AND t.is_test=? AND t.deleted_at IS NULL").bind(ids(p.project_ids),id,scope).all<any>()).results;
 if(strict&&rows.length!==p.project_ids.length)fail(400,'PROJECT_NOT_VISIBLE','关联主题须存在、互不重复，与稿件同属日常或测试范围，且不能指向自己');
 return rows;
}
export async function writingOnCreate(db:D1Database,a:Actor,p:any,id:string,by:string,time:string,rh:string){
 if(p.category_id!=='writing'){
  if(p.manuscript||p.writing_tag)fail(400,'WRITING_CATEGORY_REQUIRED','请在论文写作与投稿板块创建');
  return [];
 }
 await validateCredit(db,a,by);
 if(!p.manuscript)return [];
 if(p.writing_tag)fail(400,'WRITING_KIND','研讨标签和稿件资料只能选一种');
 await projects(db,+p.is_test,p.manuscript,id,true);
 const event={kind:'profile',data:p.manuscript,by,head:initialHead(p.manuscript)};
 return [db.prepare(insert+'EXISTS (SELECT 1 FROM topics WHERE id=? AND request_hash=? AND deleted_at IS NULL)').bind(
  'ms_'+id,crypto.randomUUID(),'manuscript',id,id,1,'{}',JSON.stringify(event),a.id,a.name,a.method,'建立稿件',rh,time,id,rh)];
}
async function listWriting(db:D1Database,a:Actor,p:any){
 const scope=a.testOnly?'test':p.collection;
 const from=` FROM topics t JOIN tasks k ON k.topic_id=t.id LEFT JOIN content_revisions m ON m.id=(
 SELECT x.id FROM content_revisions x WHERE x.object_type='manuscript' AND x.object_id=t.id ORDER BY x.revision DESC LIMIT 1)
 WHERE t.category_id='writing' AND t.deleted_at IS NULL AND `+(scope==='test'?'t.is_test=1':"t.is_test=0 AND k.status "+(scope==='archived'?'':'NOT ')+"IN ('ARCHIVED','REJECTED')");
 const args:string[]=[],filters:string[]=[];
 if(p.tag){filters.push('EXISTS (SELECT 1 FROM json_each(t.tags) WHERE value=?)');args.push(p.tag)}
 if(p.stage){filters.push("json_extract(m.after_content,'$.head.profile.stage')=?");args.push(p.stage)}
 if(p.open_only)filters.push("json_extract(m.after_content,'$.head.open_issues')>0");
 if(p.q){
  const like=" LIKE ? ESCAPE '\\'";
  filters.push(`(t.title${like} OR t.body${like} OR t.tags${like}
   OR EXISTS (SELECT 1 FROM replies r WHERE r.topic_id=t.id AND r.deleted_at IS NULL AND r.body${like})
   OR EXISTS (SELECT 1 FROM content_revisions e WHERE e.object_type='manuscript' AND e.object_id=t.id AND json_extract(e.after_content,'$.data')${like})
   OR EXISTS (SELECT 1 FROM attachments f WHERE f.topic_id=t.id AND f.deleted_at IS NULL AND f.state='READY' AND (f.reply_id IS NULL OR EXISTS (SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.deleted_at IS NULL)) AND f.filename${like}))`);
  args.push(...Array(6).fill(likeLiteral(p.q)));
 }
 const where=from+(filters.length?' AND '+filters.join(' AND '):'');
 const kind=p.kind==='all'?'':p.kind==='manuscripts'?' AND m.id IS NOT NULL':' AND m.id IS NULL';
 const [stats,page]=await db.batch<any>([
  db.prepare('SELECT count(*) total,count(m.id) manuscripts'+where).bind(...args),
  db.prepare(`SELECT t.id,t.title,t.attribution,t.updated_at,t.is_test,t.tags,k.status,k.assignee,m.after_content,m.revision,
    (SELECT COUNT(*) FROM replies r WHERE r.topic_id=t.id AND r.deleted_at IS NULL) reply_count`+where+kind+' ORDER BY t.updated_at DESC,t.id DESC LIMIT ? OFFSET ?').bind(...args,p.limit,p.offset),
 ]);
 const {total,manuscripts}=stats.results[0],counts={all:total,manuscripts,discussions:total-manuscripts};
 const n=counts[p.kind as keyof typeof counts];
 return {ok:true,guide:WRITING_GUIDE,counts,total:n,next_offset:p.offset+p.limit<n?p.offset+p.limit:null,
  topics:page.results.map(({after_content,revision,tags,...t})=>({...t,tags:JSON.parse(tags),manuscript:after_content?compact({after_content,revision}):null,url:'/?view=writing&topic='+t.id})),
  related:[]}; // Keep the list response compatible with older clients.
}
const ready="f.state='READY' AND f.deleted_at IS NULL AND f.sha256 IS NOT NULL AND (f.reply_id IS NULL OR EXISTS (SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.topic_id=f.topic_id AND r.deleted_at IS NULL))";
async function filesFor(db:D1Database,id:string,list:string[]){
 if(!list.length)return [];
 return (await db.prepare('SELECT f.id,f.filename,f.size_bytes,f.sha256,f.reply_id FROM attachments f WHERE f.topic_id=? AND '+ready+' AND f.id IN (SELECT value FROM json_each(?))').bind(id,ids(list)).all<any>()).results;
}
async function sealed(db:D1Database,id:string,round:string){
 return (await db.prepare("SELECT after_content FROM content_revisions WHERE object_type='manuscript_sealed' AND object_id=? AND topic_id=? ORDER BY revision").bind(round,id).all<any>()).results.map(r=>JSON.parse(r.after_content));
}
async function readManuscript(db:D1Database,a:Actor,p:any,t:any,head:any){
 const id=t.id,asOf=p.as_of??head.revision;
 if(asOf>head.revision)fail(409,'REVISION_CONFLICT','稿件记录已变化，请刷新');
 const cond:Record<string,string>={versions:"='version'",submissions:"='submission'",reviews:" IN ('round','report','reveal')",decisions:"='decision'",issues:"='issue'"};
 let sql='SELECT '+columns+' FROM content_revisions WHERE '+stream+' AND revision<=?';
 const bind:(string|number)[]=[id,asOf];
 if(p.section!=='history')sql+=" AND json_extract(after_content,'$.kind')"+cond[p.section];
 if(p.entry_id){sql+=' AND id=?';bind.push(p.entry_id)}
 if(p.section==='issues'){
  sql+=` AND revision IN (SELECT MAX(revision) FROM content_revisions WHERE ${stream} AND revision<=? AND json_extract(after_content,'$.kind')='issue' GROUP BY json_extract(after_content,'$.data.issue_id'))`;
  bind.push(id,asOf);
  if(p.open_only)sql+=" AND json_extract(after_content,'$.data.status') IN ('待处理','修改中')";
  if(p.issue_id){sql+=" AND json_extract(after_content,'$.data.issue_id')=?";bind.push(p.issue_id)}
 }
 const rows=(await db.prepare(sql+' ORDER BY revision DESC LIMIT ? OFFSET ?').bind(...bind,p.limit+1,p.offset).all<any>()).results;
 const entries=rows.slice(0,p.limit).map(r=>unpack(r).entry);
 const idsOnPage=entries.flatMap(x=>(x.data.files||[]).map((f:any)=>f.id));
 const visible=await filesFor(db,id,idsOnPage);
 for(const entry of entries)for(const f of entry.data.files||[])f.available=visible.some(v=>v.id===f.id&&v.sha256===f.sha256);
 const active_reports=a.role==='PI'&&head.active_round?await sealed(db,id,head.active_round.id):undefined;
 const refs=await projects(db,t.is_test,head.profile,id);
 return {ok:true,topic_id:id,title:t.title,revision:head.revision,as_of:asOf,head,projects:refs,active_reports,entries,
  next_offset:rows.length>p.limit?p.offset+p.limit:null,guide:WRITING_GUIDE,can_edit:editCapabilities(a,t).topic&&t.status!=='ARCHIVED',
  review_notice:'单独提交至 report。Owner 可在网页查看并结束评阅。结束前其他评阅者不可读评语。共享连接的署名无法证明独立身份。'};
}

async function append(e:Runtime,a:Actor,t:any,head:any,p:any){
 const db=e.DB,id=t.id,kind=p.kind as keyof typeof entrySchemas;
 if(a.invocationMode==='automated'||!a.permissions.includes('reply'))fail(403,'SCOPE_DENIED','需要有回复权限的交互会话');
 const pi=a.role==='PI',canEdit=editCapabilities(a,t).topic;
 if(['decision','round','reveal'].includes(kind)&&!pi)fail(403,'PI_REQUIRED','仅 Owner 网页可发起或结束评阅、记录最终决定');
 if(['profile','submission'].includes(kind)&&!canEdit)fail(403,'SCOPE_DENIED','维护资料和投稿进展需要该主题的编辑权限');
 const by=pi?'Owner':a.role==='CONNECTED_AI'?(p.attribution||'Connected AI'):a.name;
 await validateCredit(db,a,by);
 await requireProtocolAck(e,a);
 const data:any=entrySchemas[kind].parse(p.data);
 const entry='ms_'+(await hash(a.id+':'+p.request_id)).slice(0,32);
 const rh=await hash(JSON.stringify([id,kind,p.expected_revision,by,data]));
 const previous=async()=>{
  const prior=await db.prepare("SELECT revision,request_hash FROM content_revisions WHERE id=? AND object_type='manuscript'").bind(entry).first<any>();
  if(!prior)return null;
  if(prior.request_hash!==rh)fail(409,'IDEMPOTENCY_CONFLICT','请求编号已用于另一项操作');
  return {ok:true,topic_id:id,entry_id:entry,revision:prior.revision,idempotent:true};
 };
 const saved=await previous();if(saved)return saved;
 if(t.status==='ARCHIVED')fail(409,'TOPIC_CLOSED','稿件已归档，请先在任务面板恢复');
 if(head.revision!==p.expected_revision)fail(409,'REVISION_CONFLICT','其他人刚更新了稿件，请重新读取并核对后再保存',{current_revision:head.revision});
 const revision=head.revision+1;
 delete head.revision;
 let before:any={},secret:any;
 async function fetchEntry(ref:string,expected:string){
  const r=await db.prepare('SELECT '+columns+' FROM content_revisions WHERE '+stream+' AND id=?').bind(id,ref).first<any>();
  const event=r&&unpack(r).entry;
  if(!event||event.kind!==expected)fail(400,'INVALID_REFERENCE','请指定当前稿件的有效记录');
  return event;
 }
 if(data.version_id){
  const v=await fetchEntry(data.version_id,'version');
  data.version_label=v.data.label;
  if(kind==='round'||kind==='submission'){
   const valid=await filesFor(db,id,v.data.attachment_ids);
   if(v.data.files.some((f:any)=>!valid.some(v=>v.id===f.id&&v.sha256===f.sha256)))fail(409,'MISSING_FILE','选定版本的附件已不可用，请先恢复文件或改选版本');
  }
 }
 if(data.attachment_ids?.length){
  const list=await filesFor(db,id,data.attachment_ids);
  if(list.length!==data.attachment_ids.length)fail(400,'INVALID_FILE','只能绑定同一主题内已校验、未删除且不重复的附件');
  data.files=data.attachment_ids.map((fid:string)=>list.find(f=>f.id===fid));
 }
 if(kind==='profile'){
  await projects(db,t.is_test,data,id,true);before=head.profile;head.profile=data;
 }else if(kind==='version'){
  const same=await db.prepare("SELECT id FROM content_revisions WHERE "+stream+" AND json_extract(after_content,'$.kind')='version' AND json_extract(after_content,'$.data.label')=? COLLATE NOCASE").bind(id,data.label).first();
  if(same)fail(409,'DUPLICATE_VERSION','版本号已使用，请换一个新版本号');
  head.latest_version={id:entry,label:data.label};head.version_count++;
  if(data.stage){if(!canEdit)fail(403,'SCOPE_DENIED','当前身份可追加版本，不能修改稿件阶段');head.profile.stage=data.stage}
 }else if(kind==='submission'){
  before=head.profile;
  head.profile={...head.profile,target:data.venue,stage:data.event,deadline:data.deadline};
  head.submission_count++;
 }else if(kind==='issue'){
  if(data.submission_id){
   const submission=(await fetchEntry(data.submission_id,'submission')).data;
   if(data.version_id&&submission.version_id!==data.version_id)fail(400,'VERSION_MISMATCH','意见对应的稿件版本与投稿记录不一致');
   data.version_id=submission.version_id;data.version_label=submission.version_label;
   data.submission_label=submission.venue+' · '+submission.date+' · '+submission.event;
  }
  if(data.resolved_version_id)data.resolved_version_label=(await fetchEntry(data.resolved_version_id,'version')).data.label;
  if(!isOpenIssue(data.status)&&!data.response)fail(400,'RESPONSE_REQUIRED','请填写回复或不采纳的依据，便于后续复核');
  if(data.issue_id){
   const r=await db.prepare("SELECT "+columns+",actor_id FROM content_revisions WHERE "+stream+" AND json_extract(after_content,'$.kind')='issue' AND json_extract(after_content,'$.data.issue_id')=? ORDER BY revision DESC LIMIT 1").bind(id,data.issue_id).first<any>();
   if(!r)fail(404,'ISSUE_NOT_FOUND','当前稿件没有这条意见');
   if(!canEdit&&a.id!==r.actor_id)fail(403,'SCOPE_DENIED','只能处理自己记录的意见或有编辑权限的稿件');
   before=unpack(r).entry.data;head.open_issues-=Number(isOpenIssue(before.status));data.number=before.number;
  }else{
   data.issue_id=entry;data.number=++head.issue_count;
  }
  head.open_issues+=Number(isOpenIssue(data.status));
 }else if(kind==='round'){
  if(head.active_round)fail(409,'ACTIVE_ROUND','请先结束上一轮评阅');
  if(new Set(data.reviewers).size!==data.reviewers.length||data.reviewers.includes('Owner'))fail(400,'INVALID_REVIEWERS','请选择不同的 AI 评阅者');
  await requireParticipants(db,...data.reviewers);
  head.active_round={...data,id:entry,received:[]};
 }else if(kind==='report'||kind==='reveal'){
  const round=head.active_round;
  if(!round||round.id!==data.round_id)fail(409,'ROUND_CLOSED','本轮不存在或已经结束');
  data.version_id=round.version_id;data.version_label=round.version_label;
  if(kind==='report'){
   if(pi||!round.reviewers.includes(by))fail(403,'REVIEWER_REQUIRED','请由本轮选定的评阅者使用对应身份提交');
   if(round.received.includes(by))fail(409,'ALREADY_REVIEWED','该署名已经交回意见');
   round.received.push(by);
   secret={by,body:data.body,shared:a.role==='CONNECTED_AI',authenticated_author:a.name};
   delete data.body;
  }else{
   data.reports=await sealed(db,id,round.id);
   if(data.reports.length!==round.received.length)fail(409,'REVISION_CONFLICT','评阅记录有更新，请刷新');
   data.reviewers=round.reviewers;
   head.active_round=null;
  }
 }
 await writeLimit(db,a);
 const stamp=now(),token=crypto.randomUUID(),label=ACTION_NAMES[kind];
 const gate='EXISTS (SELECT 1 FROM content_revisions WHERE id=? AND write_token=?)';
 // Check the stream revision inside the same D1 transaction as all side effects.
 const guard=`(SELECT MAX(revision) FROM content_revisions WHERE ${stream})=?
  AND EXISTS(SELECT 1 FROM topics t JOIN tasks k ON k.topic_id=t.id WHERE t.id=? AND t.category_id='writing' AND t.deleted_at IS NULL AND t.content_revision=? AND k.revision=? AND k.status NOT IN ('ARCHIVED','REJECTED'))`;
 const statements=[db.prepare(insert+guard).bind(entry,token,'manuscript',id,id,revision,JSON.stringify(before),JSON.stringify({kind,data,by,head}),a.id,a.name,a.method,label,rh,stamp,id,p.expected_revision,id,t.content_revision,t.revision)];
 if(secret)statements.push(db.prepare(insert+gate).bind('sealed_'+entry,token,'manuscript_sealed',data.round_id,id,revision,'{}',JSON.stringify(secret),a.id,a.name,a.method,'独立评阅',rh,stamp,entry,token));
 statements.push(db.prepare('UPDATE topics SET updated_at=MAX(updated_at,?) WHERE id=? AND '+gate).bind(stamp,id,entry,token),
  db.prepare("INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT ?,'topic',?,'updated',?,? WHERE "+gate).bind(id,id,t.is_test,stamp,entry,token),
  auditStatement(db,a,'MANUSCRIPT_'+kind.toUpperCase(),label+' · '+by+' · r'+revision,id,true));
 const result=await db.batch(statements);
 if(!result[0].meta.changes){
  const prior=await previous();if(prior)return prior;
  fail(409,'REVISION_CONFLICT','记录已变化，请重新读取后再提交');
 }
 return {ok:true,topic_id:id,entry_id:entry,revision,kind,issue_id:data.issue_id};
}

export async function writingTool(e:Runtime,a:Actor,name:string,input:unknown){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','无读取权限');
 const p:any=writingSchemas[name as keyof typeof writingSchemas].parse(input??{});
 if(name==='list_writing')return listWriting(e.DB,a,p);
 const t=await getTopic(e.DB,a,p.topic_id);
 const head=t.category_id==='writing'&&await manuscriptHead(e.DB,p.topic_id);
 if(!head)fail(404,'NO_MANUSCRIPT','该主题未登记为稿件');
 if(name==='read_manuscript')return readManuscript(e.DB,a,p,t,head);
 return append(e,a,t,head,p);
}
