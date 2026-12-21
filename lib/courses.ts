import {z} from 'zod';
import {audit,fail,getTopic,hash,now,writeLimit,type Actor,type Runtime} from './forum';
import {getAttachment,publicFile} from './attachments';
import {getPaper} from './papers';
import {requireProtocolAck} from './protocol';
const id=z.string().min(1).max(100),revision=z.number().int().min(0),page={limit:z.number().int().min(1).max(50).default(30),offset:z.number().int().min(0).max(100000).default(0)};
export const COURSE_GUIDE='课程与教学目录：list_courses/read_course 读取课程与分讲材料；save_course 将已有 teaching/learning 主题登记为课程，save_course_lesson 维护分讲。资料状态不等于 Owner 的学习进度，AI 不能代填私人学习进度。附件仍归属于实际留言，课程只引用附件/回复 ID，不复制文件。归档目录不会删除原帖或附件。';
export const courseSchemas={
 import_course_lessons:z.object({course_id:id,offset:z.number().int().min(0).max(100000).default(0),preview:z.boolean().default(true)}).strict(),
 list_courses:z.object({q:z.string().trim().max(160).default(''),include_archived:z.boolean().default(false),include_tests:z.boolean().default(false),...page}).strict(),
 read_course:z.object({course_id:id,lesson_id:id.optional(),...page}).strict(),
 save_course:z.object({topic_id:id,title:z.string().trim().min(1).max(180),description:z.string().max(6000).default(''),kind:z.enum(['learning','teaching']),expected_revision:revision}).strict(),
 save_course_lesson:z.object({course_id:id,lesson_id:id.optional(),request_id:z.string().min(8).max(100),expected_revision:revision,title:z.string().trim().min(1).max(180),description:z.string().max(8000).default(''),position:z.number().int().min(1).max(100000),material_state:z.enum(['PLANNED','PREPARING','READY']).default('PLANNED'),reply_id:id.nullable().default(null),attachment_ids:z.array(id).max(20).default([]),paper_ids:z.array(id).max(10).default([])}).strict(),
 set_course_archived:z.object({course_id:id,lesson_id:id.optional(),expected_revision:revision,archived:z.boolean()}).strict(),
};
export async function getCourse(e:Runtime,a:Actor,id:string){const c=await e.DB.prepare('SELECT * FROM courses WHERE id=?').bind(id).first<any>();if(!c)fail(404,'COURSE_NOT_FOUND','课程不存在');const t=await getTopic(e.DB,a,c.topic_id);return {...c,is_test:t.is_test}}
export async function courseTool(e:Runtime,a:Actor,name:string,input:unknown):Promise<any>{
 const p=(courseSchemas as any)[name].parse(input??{}),db=e.DB;
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','当前凭据不能读取课程');
 if(name==='list_courses'){
  const conditions=['t.deleted_at IS NULL'],args:any[]=[];if(!p.include_archived)conditions.push('c.deleted_at IS NULL');if(a.testOnly)conditions.push('t.is_test=1');else if(!p.include_tests)conditions.push('t.is_test=0');if(p.q){conditions.push("(c.title LIKE ? ESCAPE '\\' OR c.description LIKE ? ESCAPE '\\')");const q='%'+p.q.replace(/[\\%_]/g,'\\$&')+'%';args.push(q,q)}
  const rows=(await db.prepare(`SELECT c.*,t.is_test,(SELECT COUNT(*) FROM course_lessons l WHERE l.course_id=c.id AND l.deleted_at IS NULL) AS lesson_count,(SELECT COUNT(*) FROM course_lessons l WHERE l.course_id=c.id AND l.deleted_at IS NULL AND l.material_state='READY') AS materials_ready FROM courses c JOIN topics t ON t.id=c.topic_id WHERE ${conditions.join(' AND ')} ORDER BY c.updated_at DESC,c.id LIMIT ? OFFSET ?`).bind(...args,p.limit+1,p.offset).all<any>()).results;
  return {ok:true,courses:rows.slice(0,p.limit),next_offset:rows.length>p.limit?p.offset+p.limit:null};
 }
 if(name==='read_course'){
  const c=await getCourse(e,a,p.course_id);let offset=p.offset;if(p.lesson_id){const target=await db.prepare('SELECT * FROM course_lessons WHERE id=? AND course_id=?').bind(p.lesson_id,c.id).first<any>();if(!target)fail(404,'LESSON_NOT_FOUND','分讲不存在');offset=(await db.prepare('SELECT COUNT(*) n FROM course_lessons WHERE course_id=? AND ((deleted_at IS NOT NULL)<? OR ((deleted_at IS NOT NULL)=? AND (position<? OR (position=? AND id<?))))').bind(c.id,target.deleted_at?1:0,target.deleted_at?1:0,target.position,target.position,target.id).first<any>()).n;offset=Math.floor(offset/p.limit)*p.limit}
  const rows=(await db.prepare('SELECT * FROM course_lessons WHERE course_id=? ORDER BY deleted_at IS NOT NULL,position,id LIMIT ? OFFSET ?').bind(c.id,p.limit+1,offset).all<any>()).results,lessons=rows.slice(0,p.limit);
  const aids=[...new Set(lessons.flatMap(l=>JSON.parse(l.attachment_ids)))],pids=[...new Set(lessons.flatMap(l=>JSON.parse(l.paper_ids)))];
  const files=aids.length?(await db.prepare(`SELECT f.* FROM attachments f JOIN topics t ON t.id=f.topic_id WHERE f.id IN (SELECT value FROM json_each(?)) AND f.state='READY' AND f.deleted_at IS NULL AND t.deleted_at IS NULL AND f.topic_id=? AND (f.reply_id IS NULL OR EXISTS(SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.topic_id=f.topic_id AND r.deleted_at IS NULL))`).bind(JSON.stringify(aids),c.topic_id).all<any>()).results.map(publicFile):[];
  const papers=pids.length?(await db.prepare(`SELECT p.id,p.metadata,t.is_test FROM papers p JOIN topics t ON t.id=p.thread_id WHERE p.id IN (SELECT value FROM json_each(?)) AND t.deleted_at IS NULL ${a.testOnly?'AND t.is_test=1':''}`).bind(JSON.stringify(pids)).all<any>()).results.map(p=>({id:p.id,title:JSON.parse(p.metadata).title})):[];
  const progress=a.role==='PI'?(await db.prepare('SELECT p.* FROM course_progress p JOIN course_lessons l ON l.id=p.lesson_id WHERE p.owner_id=? AND l.course_id=?').bind(a.id,c.id).all<any>()).results:[];
  const learned=a.role==='PI'?await db.prepare("SELECT COUNT(*) n FROM course_progress p JOIN course_lessons l ON l.id=p.lesson_id WHERE l.course_id=? AND l.deleted_at IS NULL AND p.owner_id=? AND p.state='LEARNED'").bind(c.id,a.id).first<any>():null;
  const counts=await db.prepare("SELECT COUNT(*) AS total,SUM(material_state='READY') AS materials_ready,MAX(position) AS max_position FROM course_lessons WHERE course_id=? AND deleted_at IS NULL").bind(c.id).first<any>();
  return {ok:true,course:c,lessons:lessons.map(l=>({...l,attachment_ids:JSON.parse(l.attachment_ids),paper_ids:JSON.parse(l.paper_ids),progress:progress.find(x=>x.lesson_id===l.id)||null})),files,papers,counts,max_position:counts.max_position,...(a.role==='PI'?{learned:learned?.n||0}:{}),offset,next_offset:rows.length>p.limit?offset+p.limit:null,guide:COURSE_GUIDE};
 }
 if(!a.permissions.includes('reply'))fail(403,'SCOPE_DENIED','维护课程需要 reply 权限');if(a.invocationMode==='automated')fail(403,'INTERACTIVE_REQUIRED','请在用户发起的会话中维护课程');await requireProtocolAck(e,a);await writeLimit(db,a);
 if(name==='save_course'){
  const t=await getTopic(db,a,p.topic_id);if(!['teaching','learning'].includes(t.category_id)||t.paper_id||t.failure_id)fail(400,'COURSE_TOPIC_REQUIRED','请使用教学或学习工作区的普通主题');
  const cid='course_'+(await hash(p.topic_id)).slice(0,28),old=await db.prepare('SELECT * FROM courses WHERE topic_id=?').bind(p.topic_id).first<any>(),time=now();
  if(old){if(!p.expected_revision&&old.title===p.title&&old.description===p.description&&old.kind===p.kind)return {ok:true,course_id:old.id,revision:old.revision,idempotent:true};const r=await db.prepare('UPDATE courses SET title=?,description=?,kind=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND deleted_at IS NULL').bind(p.title,p.description,p.kind,time,old.id,p.expected_revision).run();if(!r.meta.changes)fail(409,'REVISION_CONFLICT','课程已更新或归档，请重新读取后再保存')}
  else{if(p.expected_revision!==0)fail(409,'REVISION_CONFLICT','新课程的 expected_revision 必须为 0');const r=await db.prepare('INSERT OR IGNORE INTO courses(id,topic_id,title,description,kind,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').bind(cid,p.topic_id,p.title,p.description,p.kind,time,time).run();if(!r.meta.changes)fail(409,'REVISION_CONFLICT','课程已被创建，请重新读取')}
  await audit(db,a,'COURSE_SAVED',cid,p.topic_id);return {ok:true,course_id:cid};
 }
 const c=await getCourse(e,a,p.course_id);
 if(name==='import_course_lessons')return importCourseLessons(e,a,c,p);
 if(name==='set_course_archived'){
  if(a.role!=='PI')fail(403,'PI_REQUIRED','移除或恢复课程目录由 Owner 网页操作');const table=p.lesson_id?'course_lessons':'courses',objectId=p.lesson_id||c.id;
  const r=await db.prepare(`UPDATE ${table} SET deleted_at=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? ${p.lesson_id?'AND course_id=?':''}`).bind(p.archived?now():null,now(),objectId,p.expected_revision,...(p.lesson_id?[c.id]:[])).run();if(!r.meta.changes)fail(409,'REVISION_CONFLICT','目录已更新，请重新读取');await audit(db,a,'COURSE_ARCHIVE_CHANGED',objectId+' archived='+p.archived,c.topic_id);return {ok:true};
 }
 if(c.deleted_at)fail(409,'COURSE_ARCHIVED','请先恢复课程目录');
 if(p.reply_id&&!await db.prepare('SELECT id FROM replies WHERE id=? AND topic_id=? AND deleted_at IS NULL').bind(p.reply_id,c.topic_id).first())fail(400,'COURSE_REPLY_MISMATCH','课程只能引用本主题内的留言');
 for(const fid of p.attachment_ids){const f=await getAttachment(e,a,fid);if(f.topic_id!==c.topic_id||f.state!=='READY')fail(400,'COURSE_FILE_MISMATCH','材料必须是本课程主题已上传完成的附件')}
 for(const pid of p.paper_ids){const paper=await getPaper(e,a,pid);if(!!paper.is_test!==!!c.is_test)fail(400,'COURSE_PAPER_MISMATCH','课程与论文须属于相同的日常/测试范围')}
 const lid=p.lesson_id||'lesson_'+(await hash(c.id+':'+a.id+':'+p.request_id)).slice(0,28),old=await db.prepare('SELECT * FROM course_lessons WHERE id=?').bind(lid).first<any>();
 const values=[p.title,p.description,p.position,p.material_state,p.reply_id,JSON.stringify([...new Set(p.attachment_ids)]),JSON.stringify([...new Set(p.paper_ids)])];
 if(old){if(old.course_id!==c.id)fail(404,'LESSON_NOT_FOUND','此分讲不属于当前课程');if(!p.expected_revision&&JSON.stringify([old.title,old.description,old.position,old.material_state,old.reply_id,old.attachment_ids,old.paper_ids])===JSON.stringify(values))return {ok:true,lesson_id:lid,idempotent:true};const r=await db.prepare('UPDATE course_lessons SET title=?,description=?,position=?,material_state=?,reply_id=?,attachment_ids=?,paper_ids=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND deleted_at IS NULL').bind(...values,now(),lid,p.expected_revision).run();if(!r.meta.changes)fail(409,'REVISION_CONFLICT','分讲已更新或移除，请重新读取')}
 else{if(p.expected_revision!==0)fail(409,'REVISION_CONFLICT','新分讲的 expected_revision 必须为 0');const r=await db.prepare('INSERT OR IGNORE INTO course_lessons(id,course_id,title,description,position,material_state,reply_id,attachment_ids,paper_ids,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(lid,c.id,...values,now(),now()).run();if(!r.meta.changes)fail(409,'REVISION_CONFLICT','分讲已由另一个请求创建，请重新读取')}
 await db.prepare('UPDATE courses SET updated_at=? WHERE id=?').bind(now(),c.id).run();
 await audit(db,a,'COURSE_LESSON_SAVED',lid,c.topic_id);return {ok:true,lesson_id:lid};
}
export async function courseProgressAction(e:Runtime,a:Actor,input:unknown){
 if(a.role!=='PI')fail(403,'PI_REQUIRED','学习进度仅限本人网页');const p=z.object({lesson_id:id,state:z.enum(['NOT_STARTED','LEARNING','LEARNED','REVISIT']),note:z.string().max(4000).default('')}).strict().parse(input),lesson=await e.DB.prepare('SELECT * FROM course_lessons WHERE id=? AND deleted_at IS NULL').bind(p.lesson_id).first<any>();if(!lesson)fail(404,'LESSON_NOT_FOUND','分讲不存在');const course=await getCourse(e,a,lesson.course_id);if(course.deleted_at)fail(409,'COURSE_ARCHIVED','课程已归档');
 await e.DB.prepare('INSERT INTO course_progress(id,owner_id,lesson_id,state,note,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(owner_id,lesson_id) DO UPDATE SET state=excluded.state,note=excluded.note,updated_at=excluded.updated_at').bind('progress_'+await hash(a.id+':'+p.lesson_id),a.id,p.lesson_id,p.state,p.note,now()).run();return {ok:true};
}

async function importCourseLessons(e:Runtime,a:Actor,c:any,p:any){
 if(c.deleted_at)fail(409,'COURSE_ARCHIVED','请先恢复课程目录');
 const rows=(await e.DB.prepare('SELECT id,body,created_at FROM replies WHERE topic_id=? AND deleted_at IS NULL ORDER BY created_at,id LIMIT 21 OFFSET ?').bind(c.topic_id,p.offset).all<any>()).results,source=rows.slice(0,20),existing=(await e.DB.prepare('SELECT position FROM course_lessons WHERE course_id=?').bind(c.id).all<any>()).results,positions=new Set(existing.map(l=>l.position));
 const files=source.length?(await e.DB.prepare("SELECT id,reply_id,mime_type FROM attachments f WHERE topic_id=? AND reply_id IN (SELECT value FROM json_each(?)) AND state='READY' AND deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM attachments n WHERE n.replaces_id=f.id AND n.state='READY' AND n.deleted_at IS NULL AND (n.reply_id IS NULL OR EXISTS(SELECT 1 FROM replies r WHERE r.id=n.reply_id AND r.deleted_at IS NULL))) ORDER BY created_at,id").bind(c.topic_id,JSON.stringify(source.map(r=>r.id))).all<any>()).results:[];
 const candidates:any[]=[],writes:any[]=[];
 for(const r of source){const heading=r.body.match(/^\s*#{1,4}\s*第\s*(\d{1,3})\s*讲[｜|：:、\s]+([^\n]+)$/m);if(!heading)continue;const position=Number(heading[1]);if(position<1||position>1000)continue;const attached=files.filter(f=>f.reply_id===r.id),duplicate=positions.has(position),lid='lesson_'+(await hash(c.id+':import:'+r.id)).slice(0,28),title=heading[2].replace(/[*`]/g,'').trim().slice(0,180),state=attached.some(f=>f.mime_type==='application/pdf')?'READY':'PREPARING';
  candidates.push({position,title,reply_id:r.id,attachment_count:attached.length,skipped:duplicate,reason:duplicate?'该讲次已有目录，保留原条目':''});if(duplicate)continue;positions.add(position);
  if(!p.preview)writes.push(e.DB.prepare("INSERT OR IGNORE INTO course_lessons(id,course_id,title,description,position,material_state,reply_id,attachment_ids,paper_ids,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,'[]',?,? WHERE EXISTS(SELECT 1 FROM replies WHERE id=? AND topic_id=? AND deleted_at IS NULL) AND EXISTS(SELECT 1 FROM courses WHERE id=? AND deleted_at IS NULL) AND NOT EXISTS(SELECT 1 FROM course_lessons WHERE course_id=? AND position=?)").bind(lid,c.id,title,r.body.slice(0,8000),position,state,r.id,JSON.stringify(attached.slice(0,20).map(f=>f.id)),now(),now(),r.id,c.topic_id,c.id,c.id,position));
 }
 // Each guarded statement inserts at most one lesson. D1 changes also includes
 // the discussion-event trigger, so summing it would count one lesson twice.
 let imported=0;if(writes.length){const rs=await e.DB.batch(writes);imported=rs.reduce((n,r)=>n+(Number(r.meta.changes||0)>0?1:0),0);if(imported)await e.DB.prepare('UPDATE courses SET updated_at=? WHERE id=?').bind(now(),c.id).run();await audit(e.DB,a,'COURSE_LESSONS_IMPORTED',JSON.stringify({course_id:c.id,imported,offset:p.offset}),c.topic_id)}
 return {ok:true,preview:p.preview,candidates,imported,scanned:source.length,next_offset:rows.length>20?p.offset+20:null,notice:'按明确的「第 N 讲」标题建立目录；已有讲次不覆盖，不修改原帖与附件，不设置个人学习进度。更正版本请在分讲编辑中手动选择。'};
}
