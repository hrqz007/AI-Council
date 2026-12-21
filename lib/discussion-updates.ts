import {z} from 'zod';
import {fail,getTopic,hash,now,type Actor,type Runtime} from './forum';
import {publicFile} from './attachments';

const id=z.string().min(1).max(120);
export const discussionSchemas={
 open_discussion_reader:z.object({request_id:z.string().min(8).max(100),label:z.string().max(80).default('当前会话'),topic_id:id.optional(),include_tests:z.boolean().default(false)}).strict(),
 read_discussion_updates:z.object({reader_id:id,limit:z.number().int().min(1).max(50).default(15)}).strict(),
 acknowledge_discussion_updates:z.object({reader_id:id,delivery_id:id}).strict(),
};
export const DISCUSSION_READING_GUIDE='接续讨论：每个会话用唯一 request_id 调用 open_discussion_reader，并保存 reader_id。首次按页取得当前内容，以后 read_discussion_updates 只取新增、修改、删除及附件变更；实际处理成功后才 acknowledge_discussion_updates，has_more 为 true 时继续。失败不确认，不会推进游标。各会话的 reader_id 不要混用；共享 OAuth 的 label 仅备注，不证明独立身份。不会自动唤起智能体或调用付费模型。';

// Bounded, resumable historical indexing happens during normal requests, never in schema migration.
// Triggers cover all new writes, including writes concurrent with these INSERT ... SELECT batches.
export async function ensureDiscussionIndex(e:Runtime){
 if((await e.DB.prepare("SELECT ready FROM discussion_index_state WHERE id='history'").first<any>())?.ready)return true;
 const specs=[['topics','topic','id','id','1=1','created_at'],['replies','reply','id','topic_id','1=1','created_at'],['attachments','attachment','id','topic_id',"x.state='READY'",'created_at'],['tasks','task','topic_id','topic_id','1=1','updated_at'],['topic_summaries','summary','topic_id','topic_id','1=1','updated_at']];
 const missing=specs.map(([table,kind,oid,,condition])=>`SELECT 1 FROM ${table} x WHERE ${condition} AND NOT EXISTS(SELECT 1 FROM discussion_events d WHERE d.object_type='${kind}' AND d.object_id=x.${oid}) LIMIT 1`);
 const statements=specs.map(([table,kind,oid,tid,condition,time])=>e.DB.prepare(`INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT x.${tid},'${kind}',x.${oid},'snapshot',${table==='topics'?'x.is_test':`COALESCE((SELECT is_test FROM topics WHERE id=x.${tid}),0)`},x.${time} FROM ${table} x WHERE ${condition} AND NOT EXISTS(SELECT 1 FROM discussion_events d WHERE d.object_type='${kind}' AND d.object_id=x.${oid}) ORDER BY x.${time},x.${oid} LIMIT 250`));
 statements.push(e.DB.prepare(`INSERT INTO discussion_index_state(id,ready) SELECT 'history',CASE WHEN ${missing.map(q=>'EXISTS('+q+')').join(' OR ')} THEN 0 ELSE 1 END ON CONFLICT(id) DO UPDATE SET ready=excluded.ready`));
 await e.DB.batch(statements);
 return !!(await e.DB.prepare("SELECT ready FROM discussion_index_state WHERE id='history'").first<any>())?.ready;
}

export async function topicSequence(e:Runtime,topicId:string){return (await e.DB.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM discussion_events WHERE topic_id=? AND object_type!=\'summary\'').bind(topicId).first<any>()).n as number}
export async function summaryCoverage(e:Runtime,topicId:string,covered:number|null){
 const indexReady=await ensureDiscussionIndex(e);const latest=await topicSequence(e,topicId);
 const counts=await e.DB.prepare(`SELECT COUNT(*) AS total,
 SUM(CASE WHEN EXISTS(SELECT 1 FROM discussion_events d WHERE d.object_type='reply' AND d.object_id=r.id AND d.seq<=?) THEN 1 ELSE 0 END) AS covered,
 (SELECT COUNT(DISTINCT object_type||':'||object_id) FROM discussion_events WHERE topic_id=? AND object_type!='summary' AND seq>?) AS pending_changes
 FROM replies r WHERE r.topic_id=? AND r.deleted_at IS NULL`).bind(covered??0,topicId,covered??0,topicId).first<any>();
 const first=await e.DB.prepare(`SELECT r.id FROM replies r WHERE r.topic_id=? AND r.deleted_at IS NULL AND EXISTS(SELECT 1 FROM discussion_events d WHERE d.object_type='reply' AND d.object_id=r.id AND d.seq>?) ORDER BY r.created_at,r.id LIMIT 1`).bind(topicId,covered??0).first<any>();
 return {index_ready:indexReady,known:covered!==null,through_sequence:covered,latest_sequence:latest,reply_total:counts.total,covered_replies:covered===null?null:counts.covered||0,new_replies:covered===null?null:counts.total-(counts.covered||0),pending_changes:covered===null?null:counts.pending_changes,first_pending_reply_id:first?.id??null,notice:'覆盖范围由摘要作者明确标注，不代表系统自动验证了结论。'};
}
export async function validateCoverage(e:Runtime,topicId:string,value:number|undefined){
 if(value===undefined)return;
 if(!await ensureDiscussionIndex(e))fail(409,'INDEX_INITIALIZING','正在分批整理历史记录，请重新读取摘要后再标注覆盖范围');
 const latest=await topicSequence(e,topicId);
 if(value>latest||value<0||(value!==0&&!await e.DB.prepare("SELECT seq FROM discussion_events WHERE seq=? AND topic_id=? AND object_type!='summary'").bind(value,topicId).first()))fail(400,'INVALID_COVERAGE','请使用 read_summary 返回的 coverage.latest_sequence，不能使用其他主题或未来的进度');
}

async function eventContent(e:Runtime,a:Actor,event:any){
 const t=await e.DB.prepare('SELECT id,title,body,category_id,author_id,attribution,created_at,updated_at,content_revision,deleted_at,is_test FROM topics WHERE id=?').bind(event.topic_id).first<any>();
 if(!t||t.deleted_at||(!event.allow_tests&&t.is_test)||(a.testOnly&&!t.is_test))return {state:'deleted',reason:'主题已删除或移出当前范围'};
 if(event.object_type==='topic')return {state:'current',data:{...t,deleted_at:undefined,course_id:(await e.DB.prepare('SELECT id FROM courses WHERE topic_id=? AND deleted_at IS NULL').bind(t.id).first<any>())?.id??null}};
 if(event.object_type==='reply'){
  const r=await e.DB.prepare('SELECT r.id,r.topic_id,r.body,r.author_id,r.attribution,r.reply_to_id,r.created_at,r.edited_at,r.content_revision,u.name AS authenticated_author,u.role AS author_role FROM replies r JOIN users u ON u.id=r.author_id WHERE r.id=? AND r.deleted_at IS NULL').bind(event.object_id).first<any>();
  return r?{state:'current',data:r}:{state:'deleted'};
 }
 if(event.object_type==='attachment'){
  const f=await e.DB.prepare("SELECT f.* FROM attachments f WHERE f.id=? AND f.state='READY' AND f.deleted_at IS NULL AND (f.reply_id IS NULL OR EXISTS(SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.deleted_at IS NULL))").bind(event.object_id).first<any>();
  return f?{state:'current',data:publicFile(f)}:{state:'deleted'};
 }
 if(event.object_type==='summary'){
  const s=await e.DB.prepare('SELECT revision,content,updated_at,covered_event_seq FROM topic_summaries WHERE topic_id=?').bind(event.topic_id).first<any>();
  return s?{state:'current',data:{...s,content:JSON.parse(s.content)}}:{state:'deleted'};
 }
 const task=await e.DB.prepare('SELECT status,assignee,next_actor,revision FROM tasks WHERE topic_id=?').bind(event.topic_id).first();
 return task?{state:'current',data:task}:{state:'deleted'};
}
export async function discussionTool(e:Runtime,a:Actor,name:string,input:unknown){
 const p=(discussionSchemas as any)[name].parse(input??{}),db=e.DB;
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');
 const indexReady=await ensureDiscussionIndex(e);
 if(name==='open_discussion_reader'){
  if(p.topic_id)await getTopic(db,a,p.topic_id);
  const readerId='reader_'+(await hash(a.id+':'+p.request_id)).slice(0,40),test=p.include_tests||a.testOnly?1:0;
  await db.prepare('INSERT OR IGNORE INTO discussion_readers(id,actor_id,label,topic_id,include_tests,created_at) VALUES (?,?,?,?,?,?)').bind(readerId,a.id,p.label,p.topic_id??null,test,now()).run();
  const r=await db.prepare('SELECT * FROM discussion_readers WHERE id=? AND actor_id=?').bind(readerId,a.id).first<any>();
  if(r.topic_id!==(p.topic_id??null)||r.include_tests!==test||r.label!==p.label)fail(409,'IDEMPOTENCY_CONFLICT','此 request_id 已用于其他读取会话');
  return {ok:true,reader_id:readerId,cursor:r.cursor,scope:{topic_id:r.topic_id,include_tests:!!r.include_tests},identity_scope:a.role==='CONNECTED_AI'?'共享账号下的独立阅读游标；备注不证明独立 Agent 身份':'服务端认证身份下的阅读游标',guide:DISCUSSION_READING_GUIDE};
 }
 const reader=await db.prepare('SELECT * FROM discussion_readers WHERE id=? AND actor_id=?').bind(p.reader_id,a.id).first<any>();
 if(!reader)fail(404,'READER_NOT_FOUND','阅读会话不存在或不属于此认证主体');
 if(name==='acknowledge_discussion_updates'){
  const receipt=await db.prepare('SELECT * FROM discussion_deliveries WHERE id=? AND reader_id=?').bind(p.delivery_id,reader.id).first<any>();
  if(!receipt)fail(404,'DELIVERY_NOT_FOUND','没有该批次的有效读取回执');
  if(receipt.acknowledged_at)return {ok:true,cursor:reader.cursor,idempotent:true};
  if(receipt.expires_at<=now())fail(410,'DELIVERY_EXPIRED','读取回执已过期；请重新获取增量，旧游标未改变');
  const result=await db.batch([
   db.prepare('UPDATE discussion_readers SET cursor=? WHERE id=? AND actor_id=? AND cursor=?').bind(receipt.through_seq,reader.id,a.id,receipt.from_seq),
   db.prepare('UPDATE discussion_deliveries SET acknowledged_at=? WHERE id=? AND EXISTS(SELECT 1 FROM discussion_readers WHERE id=? AND cursor=?)').bind(now(),receipt.id,reader.id,receipt.through_seq)
  ]);
  if(!result[0].meta.changes)fail(409,'CURSOR_CHANGED','此会话已确认了另一批次；请读取最新增量，不要并行推进同一游标');
  return {ok:true,cursor:receipt.through_seq};
 }
 const head=(await db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM discussion_events').first<any>()).n;
 const where=['seq>?','seq<=?'];const args:any[]=[reader.cursor,head];
 if(reader.topic_id){where.push('topic_id=?');args.push(reader.topic_id)}
 if(!reader.include_tests){where.push('is_test=0')}
 if(a.testOnly)where.push('is_test=1');
 // Coalesce changes to the same object; revisions remain available from list_revisions.
 const candidates=(await db.prepare(`SELECT d.* FROM discussion_events d JOIN (SELECT MAX(seq) AS last_seq FROM discussion_events WHERE ${where.join(' AND ')} GROUP BY object_type,object_id) x ON d.seq=x.last_seq ORDER BY d.seq LIMIT ?`).bind(...args,p.limit+1).all<any>()).results;
 const updates:any[]=[];let bytes=0;
 for(const event of candidates.slice(0,p.limit)){
  const content=await eventContent(e,a,{...event,allow_tests:!!reader.include_tests});
  const item={sequence:event.seq,topic_id:event.topic_id,object_type:event.object_type,object_id:event.object_id,operation:content.state==='deleted'?'delete':event.operation,changed_at:event.created_at,url:'/?topic='+encodeURIComponent(event.topic_id)+(event.object_type==='reply'&&content.state!=='deleted'?'&reply='+encodeURIComponent(event.object_id):''),...content};
  const size=new TextEncoder().encode(JSON.stringify(item)).length;
  if(updates.length&&bytes+size>160000)break;
  updates.push(item);bytes+=size;
 }
 const hasMore=updates.length<candidates.length,through=hasMore?(updates.at(-1)?.sequence??reader.cursor):head;
 const delivery='delivery_'+crypto.randomUUID(),expires=new Date(Date.now()+86400000).toISOString();
 await db.batch([
  db.prepare('DELETE FROM discussion_deliveries WHERE reader_id=? AND expires_at<?').bind(reader.id,now()),
  db.prepare('INSERT INTO discussion_deliveries(id,reader_id,from_seq,through_seq,expires_at) VALUES (?,?,?,?,?)').bind(delivery,reader.id,reader.cursor,through,expires)
 ]);
 return {ok:true,reader_id:reader.id,from_cursor:reader.cursor,through_cursor:through,delivery_id:delivery,expires_at:expires,has_more:hasMore||!indexReady,index_ready:indexReady,updates,notice:'返回各对象的最新可见内容；删除只返回标识。处理成功后确认 delivery_id 才会推进游标。附件字节按需调用 download_attachment，回执不表示已下载附件。'};
}

export async function threadReadState(e:Runtime,a:Actor,topicId:string){
 const indexReady=await ensureDiscussionIndex(e);
 const r=await e.DB.prepare(`SELECT COALESCE((SELECT through_seq FROM topic_read_marks WHERE actor_id=? AND topic_id=?),0) AS read_through,COALESCE(MAX(seq),0) AS latest_sequence FROM discussion_events WHERE topic_id=?`).bind(a.id,topicId,topicId).first<any>();
 const first=await e.DB.prepare(`SELECT r.id FROM replies r WHERE r.topic_id=? AND r.deleted_at IS NULL AND EXISTS(SELECT 1 FROM discussion_events d WHERE d.object_type='reply' AND d.object_id=r.id AND d.seq>?) ORDER BY r.created_at,r.id LIMIT 1`).bind(topicId,r.read_through).first<any>();
 return {...r,index_ready:indexReady,has_unread:r.latest_sequence>r.read_through,first_unread_reply_id:first?.id??null};
}
export async function workbenchAction(e:Runtime,a:Actor,name:string,input:any){
 if(a.role!=='PI')fail(403,'PI_REQUIRED','个人工作台仅用于负责人网页会话');
 if(name==='mark_topic_read'){
  const p=z.object({topic_id:id,through_sequence:z.number().int().min(0)}).strict().parse(input);
  await getTopic(e.DB,a,p.topic_id);const state=await threadReadState(e,a,p.topic_id);
  if(p.through_sequence>state.latest_sequence||(p.through_sequence>0&&!await e.DB.prepare('SELECT seq FROM discussion_events WHERE topic_id=? AND seq=?').bind(p.topic_id,p.through_sequence).first()))fail(400,'INVALID_READ_MARK','请使用本主题实际返回的读取位置');
  await e.DB.prepare('INSERT INTO topic_read_marks(id,actor_id,topic_id,through_seq,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(actor_id,topic_id) DO UPDATE SET through_seq=MAX(through_seq,excluded.through_seq),updated_at=excluded.updated_at').bind('mark_'+await hash(a.id+':'+p.topic_id),a.id,p.topic_id,p.through_sequence,now()).run();
  return {ok:true,...await threadReadState(e,a,p.topic_id)};
 }
 const indexReady=await ensureDiscussionIndex(e);
 const p=z.object({filter:z.enum(['unread','replies','waiting','all']).default('unread'),limit:z.number().int().min(1).max(50).default(20),offset:z.number().int().min(0).max(100000).default(0)}).strict().parse(input);
 const cte=`WITH inbox AS (SELECT t.id,t.title,t.category_id,t.updated_at,k.status,k.assignee,k.next_actor,
 COALESCE(m.through_seq,0) AS read_through,COALESCE((SELECT MAX(seq) FROM discussion_events WHERE topic_id=t.id),0) AS latest_sequence,
 (SELECT COUNT(*) FROM replies r WHERE r.topic_id=t.id AND r.deleted_at IS NULL AND EXISTS(SELECT 1 FROM discussion_events d WHERE d.object_type='reply' AND d.object_id=r.id AND d.seq>COALESCE(m.through_seq,0))) AS changed_replies,
 (SELECT COUNT(*) FROM replies r WHERE r.topic_id=t.id AND r.deleted_at IS NULL AND r.author_id!=? AND (r.reply_to_id IN(SELECT id FROM replies WHERE author_id=?) OR (r.reply_to_id IS NULL AND t.author_id=?)) AND EXISTS(SELECT 1 FROM discussion_events d WHERE d.object_type='reply' AND d.object_id=r.id AND d.seq>COALESCE(m.through_seq,0))) AS replies_to_me,
 (SELECT r.id FROM replies r WHERE r.topic_id=t.id AND r.deleted_at IS NULL AND EXISTS(SELECT 1 FROM discussion_events d WHERE d.object_type='reply' AND d.object_id=r.id AND d.seq>COALESCE(m.through_seq,0)) ORDER BY r.created_at,r.id LIMIT 1) AS first_unread_reply_id,
 p.id AS paper_id,fc.id AS failure_id
 FROM topics t LEFT JOIN tasks k ON k.topic_id=t.id LEFT JOIN topic_read_marks m ON m.topic_id=t.id AND m.actor_id=? LEFT JOIN papers p ON p.thread_id=t.id LEFT JOIN failure_cases fc ON fc.thread_id=t.id WHERE t.deleted_at IS NULL AND t.is_test=0)`;
 const args=[a.id,a.id,a.id,a.id];
 const filter=p.filter==='unread'?'latest_sequence>read_through':p.filter==='replies'?'replies_to_me>0':p.filter==='waiting'?"(next_actor='Owner' OR status='WAITING_FOR_OWNER') AND status NOT IN ('COMPLETED','ARCHIVED','CLOSED','REJECTED')":'1=1';
 const [rows,counts,recentPapers,recentFiles]=await Promise.all([
  e.DB.prepare(cte+` SELECT * FROM inbox WHERE ${filter} ORDER BY latest_sequence DESC,id LIMIT ? OFFSET ?`).bind(...args,p.limit,p.offset).all<any>(),
  e.DB.prepare(cte+` SELECT COUNT(*) AS total,SUM(latest_sequence>read_through) AS unread,SUM(replies_to_me>0) AS replies,SUM((next_actor='Owner' OR status='WAITING_FOR_OWNER') AND status NOT IN ('COMPLETED','ARCHIVED','CLOSED','REJECTED')) AS waiting,SUM(${filter}) AS filtered FROM inbox`).bind(...args).first<any>(),
  e.DB.prepare(`SELECT p.id,json_extract(p.metadata,'$.title') AS title,json_extract(p.metadata,'$.title_zh') AS title_zh,p.reading_state,p.updated_at FROM papers p JOIN topics t ON t.id=p.thread_id WHERE t.deleted_at IS NULL AND t.is_test=0 ORDER BY p.updated_at DESC LIMIT 5`).all<any>(),
  e.DB.prepare("SELECT f.id,f.topic_id,f.reply_id,f.filename,f.display_name,f.created_at FROM attachments f JOIN topics t ON t.id=f.topic_id WHERE t.deleted_at IS NULL AND t.is_test=0 AND f.state='READY' AND f.deleted_at IS NULL AND (f.reply_id IS NULL OR EXISTS(SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.deleted_at IS NULL)) ORDER BY f.created_at DESC,f.id LIMIT 6").all<any>()
 ]);
 return {ok:true,index_ready:indexReady,topics:rows.results,counts,total:counts.filtered,next_offset:p.offset+p.limit<counts.filtered?p.offset+p.limit:null,recent_papers:recentPapers.results,recent_files:recentFiles.results};
}
