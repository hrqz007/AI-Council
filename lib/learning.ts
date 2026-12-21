import {learningSchemas} from './learning-contracts';
import {cleanText,sentenceContext} from './learning-context';
import {fail,ForumError,hash,now,sameOrigin,type Actor,type Runtime} from './forum';
import {getPaper} from './papers';
import {getAttachment} from './attachments';
import {translate,reservation} from './paper-translation';
import {translationSettings} from './translation-config';
import {learningExport} from './learning-export';
const readRow=(r:any)=>({...r,data:JSON.parse(r.data)});
async function entry(e:Runtime,a:Actor,id:string){const r=await e.DB.prepare('SELECT * FROM learning_entries WHERE id=? AND owner_id=?').bind(id,a.id).first<any>();if(!r)fail(404,'LEARNING_NOT_FOUND','收藏不存在');return readRow(r)}
function revision(r:any,p:any){if(r.revision!==p.revision)fail(409,'REVISION_CONFLICT','记录已在另一窗口更新，请刷新后再操作')}
async function validateSource(e:Runtime,a:Actor,d:any){if(!d.paper_id){if(d.file_id||d.job_id)fail(400,'PAPER_REQUIRED','来源记录需要论文 ID');return}
 const paper=await getPaper(e,a,d.paper_id);if(d.file_id){const file=await getAttachment(e,a,d.file_id);if(file.topic_id!==paper.thread_id||file.state!=='READY'||file.sha256!==d.source_sha256)fail(409,'SOURCE_CHANGED','来源文件版本不一致，请重新打开论文')}
 if(d.job_id){const j=await e.DB.prepare('SELECT paper_id,file_id,source_sha256,pages FROM paper_translation_jobs WHERE id=?').bind(d.job_id).first<any>();if(!j||j.paper_id!==d.paper_id||j.file_id!==d.file_id||j.source_sha256!==d.source_sha256||d.page>j.pages)fail(409,'SOURCE_CHANGED','来源译稿与页码不一致')}
}
export async function cachedReadingTranslation(e:Runtime,a:Actor,text:string,paperId:string,retry=false){
 const db=e.DB,source=cleanText(text);if(paperId)await getPaper(e,a,paperId);
 const old=await db.prepare("SELECT zh,model FROM reading_translations WHERE owner_id=? AND paper_id=? AND source=? AND state='DONE' ORDER BY updated_at DESC LIMIT 1").bind(a.id,paperId,source).first<any>();
 if(old)return {...old,cached:true};
 fail(409,'TRANSLATION_ESTIMATE_REQUIRED','新译文请在阅读器划词后先估费并确认；收藏和上下文保存不会自动调用付费API。');
}
export async function learningAction(e:Runtime,a:Actor,action:string,input:unknown,req:Request):Promise<any>{
 if(a.role!=='PI'||a.testOnly||a.method.startsWith('agent-key:'))fail(403,'PI_REQUIRED','个人词句库仅供负责人网页会话使用');sameOrigin(req);
 const p=(learningSchemas as any)[action].parse(input),db=e.DB;
 if(action==='learning_translate')return {ok:true,...await cachedReadingTranslation(e,a,p.text,p.paper_id,p.retry)};
 if(action==='learning_list'||action==='learning_export'){
  let where='owner_id=? AND deleted=?',args:any[]=[a.id,Number(p.deleted)];if(p.kind){where+=' AND kind=?';args.push(p.kind)}if(p.q){where+=" AND (instr(lower(data),lower(?))>0)";args.push(p.q)}if(p.due){where+=" AND kind!='note' AND due_at<=?";args.push(now())}
  const total=(await db.prepare('SELECT COUNT(*) AS n FROM learning_entries WHERE '+where).bind(...args).first<any>()).n;
  if(action==='learning_export'&&total>2000)fail(413,'EXPORT_TOO_LARGE','单次可导出 2000 条，请按类型或关键词筛选');
  const rows=(await db.prepare('SELECT * FROM learning_entries WHERE '+where+' ORDER BY '+(p.due?'due_at':'updated_at')+(p.due?' ASC':' DESC')+',id LIMIT ? OFFSET ?').bind(...args,action==='learning_export'?2000:p.limit,action==='learning_export'?0:p.offset).all<any>()).results.map(readRow);
  if(action==='learning_export'){const x=learningExport(rows,p.format,p.kind||'all');return new Response(new Uint8Array(x.bytes),{headers:{'Content-Type':x.mime,'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(x.filename),'Cache-Control':'private, no-store'}})}
  return {ok:true,entries:rows,total,next_offset:p.offset+rows.length<total?p.offset+rows.length:null};
 }
 if(action==='learning_save'){
  const d={...p.data,english:cleanText(p.data.english)};if(p.kind==='word'&&d.english.length>150)fail(400,'WORD_TOO_LONG','单词或短语最多 150 个字符，请改存长难句');
  if(!d.english)fail(400,'EMPTY_SELECTION','请选择有效文字');
  d.context=sentenceContext(d.context||d.english,d.english);if(d.context!==cleanText(p.data.context||p.data.english))d.context_zh='';
  await validateSource(e,a,d);const time=now();
  if(p.id){const old=await entry(e,a,p.id);revision(old,p);const saved=await db.prepare('UPDATE learning_entries SET kind=?,data=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=?').bind(p.kind,JSON.stringify(d),time,p.id,a.id,p.revision).run();if(!saved.meta.changes)fail(409,'REVISION_CONFLICT','记录已更新，请刷新');return {ok:true,entry:await entry(e,a,p.id)}}
  const id='learn_'+(await hash(JSON.stringify([a.id,p.kind,d.english.toLowerCase(),d.paper_id,d.file_id,d.source_sha256,d.page]))).slice(0,40);
  const saved=await db.prepare('INSERT OR IGNORE INTO learning_entries(id,owner_id,kind,data,due_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').bind(id,a.id,p.kind,JSON.stringify(d),time,time,time).run();
  return {ok:true,entry:await entry(e,a,id),reused:!saved.meta.changes};
 }
 const row=await entry(e,a,p.id);revision(row,p);
 if(action==='learning_context_translate'){
  if(row.data.context_zh)return {ok:true,entry:row,cached:true};
  const text=sentenceContext(row.data.context||row.data.english,row.data.english),r=await cachedReadingTranslation(e,a,text,row.data.paper_id,p.retry);
  const d={...row.data,context:text,context_zh:r.zh,zh:row.data.zh||(cleanText(row.data.english)===text?r.zh:'')};
  const saved=await db.prepare('UPDATE learning_entries SET data=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=?').bind(JSON.stringify(d),now(),row.id,a.id,row.revision).run();
  if(!saved.meta.changes)fail(409,'REVISION_CONFLICT','句子译文已缓存；收藏被另一窗口修改，请刷新后再次补译');return {ok:true,entry:await entry(e,a,row.id),cached:r.cached};
 }
 let result;
 if(action==='learning_archive')result=await db.prepare('UPDATE learning_entries SET deleted=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=?').bind(Number(p.deleted),now(),row.id,a.id,row.revision).run();
 else if(action==='learning_review'){
  if(row.deleted||row.kind==='note')fail(400,'NOT_REVIEWABLE','此记录不参与复习');
  const days=p.grade==='again'?0:p.grade==='hard'?1:p.grade==='good'?Math.max(2,Math.min(365,row.interval_days*2||2)):Math.max(4,Math.min(365,row.interval_days*3||4));
  const due=new Date(Date.now()+(days?days*86400000:600000)).toISOString();
  result=await db.prepare('UPDATE learning_entries SET review_count=review_count+1,interval_days=?,due_at=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND revision=?').bind(days,due,now(),row.id,a.id,row.revision).run();
 }else fail(404,'UNKNOWN_ACTION','未知词句库操作');
 if(!result.meta.changes)fail(409,'REVISION_CONFLICT','记录已更新，请刷新');return {ok:true,entry:await entry(e,a,row.id)};
}
