import {z} from 'zod';
import {fail,now,requireApprovalSession,type Actor,type Runtime} from './forum';
import {PROTOCOL_TOPIC} from './protocol';
const tables={topic:'topics',reply:'replies',attachment:'attachments',paper_document:'paper_documents'} as const;
export async function recycleAction(e:Runtime,a:Actor,action:string,input:unknown,req:Request){
 if(a.role!=='PI')fail(403,'PI_REQUIRED','仅 Owner 网页管理员可管理回收站');await requireApprovalSession(e,a,req);
 if(action==='permanent_delete')fail(403,'PERMANENT_DELETE_DISABLED','当前仅支持软删除和恢复；不启用永久删除或自动清空');
 if(action==='list_trash'){
  const p=z.object({offset:z.number().int().min(0).max(100000).default(0)}).strict().parse(input),n=(await e.DB.prepare('SELECT COUNT(*) AS n FROM recycle_items WHERE restored_at IS NULL').first<any>()).n;
  return {ok:true,items:(await e.DB.prepare('SELECT * FROM recycle_items WHERE restored_at IS NULL ORDER BY deleted_at DESC,id LIMIT 30 OFFSET ?').bind(p.offset).all()).results,total:n,next_offset:p.offset+30<n?p.offset+30:null,retention:'至少保留 30 天；当前不自动清空，附件仍计入配额。'};
 }
 if(action==='soft_delete'){
  const p=z.object({object_type:z.enum(['topic','reply','attachment','paper_document']),object_id:z.string().max(100),confirmation:z.literal('移入回收站')}).strict().parse(input),table=tables[p.object_type];
  const row=await e.DB.prepare('SELECT * FROM '+table+' WHERE id=?').bind(p.object_id).first<any>();if(!row)fail(404,'NOT_FOUND','对象不存在');const parent=p.object_type==='paper_document'?await e.DB.prepare('SELECT thread_id FROM papers WHERE id=?').bind(row.paper_id).first<any>():null;const topic=p.object_type==='topic'?row.id:parent?.thread_id||row.topic_id;
  if(p.object_type==='paper_document'&&!['READING','SYNTHESIS'].includes(row.kind))fail(400,'DOCUMENT_KIND_UNSUPPORTED','自动译文按论文档案统一管理，不能删除单个翻译片段');
  if(p.object_type==='paper_document'&&!await e.DB.prepare('SELECT id FROM topics WHERE id=? AND deleted_at IS NULL').bind(topic).first())fail(409,'RESTORE_PARENT_FIRST','请先恢复所属论文');
  if(topic===PROTOCOL_TOPIC)fail(403,'PROTOCOL_PROTECTED','正式协议原主题、确认记录及附件受保护，请使用协议版本管理');
  if(row.deleted_at)return {ok:true,object_id:row.id,idempotent:true};
  if(p.object_type==='attachment'&&['FINALIZING','EXPIRING'].includes(row.state))fail(409,'FILE_BUSY','文件正在提交或清理，请稍后处理');
  const t=now(),id=crypto.randomUUID();const rs=await e.DB.batch([
   e.DB.prepare('INSERT INTO recycle_items(id,object_type,object_id,topic_id,label,deleted_by,auth_method,deleted_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM '+table+' WHERE id=? AND deleted_at IS NULL)').bind(id,p.object_type,row.id,topic,String(row.title??row.filename??row.body).slice(0,160),a.id,a.method,t,row.id),
   e.DB.prepare('UPDATE '+table+' SET deleted_at=? WHERE id=? AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM recycle_items WHERE id=?)').bind(t,row.id,id),
   e.DB.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM recycle_items WHERE id=?)').bind('trash:'+id,topic,a.id,a.name,a.method,a.name,'SOFT_DELETED',JSON.stringify({object_type:p.object_type,object_id:row.id,recycle_id:id}),t,id)
  ]);if(!rs[0].meta.changes)fail(409,'RECYCLE_CONFLICT','对象已改变，请刷新');return {ok:true,recycle_id:id,object_id:row.id,deleted_at:t,permanent:false};
 }
 const p=z.object({recycle_id:z.string().max(100)}).strict().parse(input),item=await e.DB.prepare('SELECT * FROM recycle_items WHERE id=?').bind(p.recycle_id).first<any>();if(!item)fail(404,'NOT_FOUND','回收记录不存在');if(item.restored_at)return {ok:true,idempotent:true};
 const table=tables[item.object_type as keyof typeof tables];if(!table)fail(400,'INVALID_TYPE','未知对象类型');
 const row=await e.DB.prepare('SELECT * FROM '+table+' WHERE id=?').bind(item.object_id).first<any>();if(!row||row.deleted_at!==item.deleted_at)fail(409,'RECYCLE_CONFLICT','此回收记录已过期，请刷新');
 if(item.object_type!=='topic'&&!await e.DB.prepare('SELECT id FROM topics WHERE id=? AND deleted_at IS NULL').bind(item.topic_id).first())fail(409,'RESTORE_PARENT_FIRST','请先恢复父主题');
 if(item.object_type==='attachment'&&row.reply_id&&!await e.DB.prepare('SELECT id FROM replies WHERE id=? AND deleted_at IS NULL').bind(row.reply_id).first())fail(409,'RESTORE_PARENT_FIRST','请先恢复关联回复');
 if(item.object_type==='paper_document'&&row.kind==='SYNTHESIS'&&await e.DB.prepare("SELECT id FROM paper_documents WHERE paper_id=? AND kind='SYNTHESIS' AND deleted_at IS NULL AND id!=?").bind(row.paper_id,row.id).first())fail(409,'SYNTHESIS_EXISTS','已有新的综合摘要，请先将当前摘要移入回收站，再恢复此版本');
 const t=now(),event=crypto.randomUUID();const rs=await e.DB.batch([
 e.DB.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM recycle_items WHERE id=? AND restored_at IS NULL) AND EXISTS (SELECT 1 FROM '+table+' WHERE id=? AND deleted_at=?)').bind(event,item.topic_id,a.id,a.name,a.method,a.name,'TRASH_RESTORED',JSON.stringify({object_type:item.object_type,object_id:item.object_id,recycle_id:item.id}),t,item.id,item.object_id,item.deleted_at),
 e.DB.prepare('UPDATE '+table+' SET deleted_at=NULL WHERE id=? AND deleted_at=? AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?)').bind(item.object_id,item.deleted_at,event),
 e.DB.prepare('UPDATE recycle_items SET restored_at=?,restored_by=? WHERE id=? AND restored_at IS NULL AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?)').bind(t,a.id,item.id,event)
 ]);if(!rs[0].meta.changes)fail(409,'RECYCLE_CONFLICT','回收状态已改变，请刷新');return {ok:true,object_id:item.object_id,restored_at:t};
}
