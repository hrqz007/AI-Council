import {translationAgentTool,translationWorkflow} from './translation-agent';
import {readyFileBytes} from './file-resources';
import {type Runtime,type Actor,fail,hash,now,writeLimit} from './forum';
import {getPaper,paperCapabilities} from './papers';
import {getAttachment} from './attachments';
import {requireProtocolAck} from './protocol';
import {paperExtensionSchemas,translationData,synthesisData,independentReadingData} from './paper-extension-contracts';
import {resolveMetadata} from './paper-metadata';
const json=(s:string)=>JSON.parse(s);
const independent=(a:Actor)=>a.method.startsWith('agent-key:')&&a.role==='AGENT';
export function canEditDocument(a:Actor,d:any,p:any){return a.invocationMode!=='automated'&&(a.role==='PI'||d.kind==='SYNTHESIS'&&paperCapabilities(a,p).reading||independent(a)&&d.identity_scope==='INDEPENDENT_AGENT'&&d.created_by===a.id&&a.permissions.includes('edit_summary'))}
async function pdf(e:Runtime,a:Actor,p:any,id:string){const f=await getAttachment(e,a,id);if(f.topic_id!==p.thread_id||f.state!=='READY'||f.mime_type!=='application/pdf')fail(400,'PAPER_FILE_MISMATCH','来源须为本论文已保存的 PDF');return f}
const docMeta=(a:Actor,d:any,p:any)=>({...d,data:undefined,can_edit:canEditDocument(a,d,p),pdf_version_changed:!!d.source_pdf_id&&d.source_pdf_id!==p.primary_pdf_id});
export async function documentIndex(e:Runtime,a:Actor,p:any,kind?:string,limit=10,offset=0){
 const where="paper_id=? AND d.deleted_at IS NULL AND (kind!='TRANSLATION' OR EXISTS (SELECT 1 FROM paper_translation_chunks c WHERE c.document_id=d.id))"+(kind?' AND kind=?':''),args=kind?[p.id,kind]:[p.id];const rows=(await e.DB.prepare('SELECT d.*,u.name AS authenticated_author FROM paper_documents d JOIN users u ON u.id=d.created_by WHERE d.'+where+' ORDER BY d.updated_at DESC,d.id LIMIT ? OFFSET ?').bind(...args,limit,offset).all<any>()).results;
 const n=(await e.DB.prepare('SELECT COUNT(*) AS n FROM paper_documents d WHERE '+where).bind(...args).first<any>()).n;
 return {ok:true,translation_workflow:translationWorkflow,documents:rows.map(d=>docMeta(a,d,p)),total:n,next_offset:offset+limit<n?offset+limit:null,identity_notice:'声明署名不等于独立身份。共享 OAuth 的独立精读/译稿提交后不允许 AI 覆盖，请追加一份更正；Owner 网页和具有 edit_summary 的原独立身份可保留版本地修改。'};
}
// All content changes, the before/after snapshot and audit are one CAS transaction.
async function commit(e:Runtime,a:Actor,paper:any,table:string,id:string,objectType:string,old:any,next:any,input:any,action:string){
 const rid='paper_ext_'+(await hash(a.id+':'+input.request_id)).slice(0,28),rh=await hash(JSON.stringify({action,input}));const prior=await e.DB.prepare('SELECT revision,request_hash FROM content_revisions WHERE id=?').bind(rid).first<any>();
 if(prior){if(prior.request_hash!==rh)fail(409,'IDEMPOTENCY_CONFLICT','请求 ID 已用于不同内容');return {ok:true,id,revision:prior.revision,idempotent:true}}
 const revision=old?.revision??0;if(input.expected_revision!==revision)fail(409,'REVISION_CONFLICT','内容已更新，请重新读取后合并',{current_revision:revision});
 await writeLimit(e.DB,a);const token=crypto.randomUUID(),time=now(),rev=revision+1,guard=old?'EXISTS (SELECT 1 FROM '+table+' WHERE id=? AND revision=?'+(table==='paper_documents'?' AND deleted_at IS NULL':'')+')':'NOT EXISTS (SELECT 1 FROM '+table+' WHERE id=?)',exists='EXISTS (SELECT 1 FROM content_revisions WHERE id=? AND write_token=?)';
 next={...next,revision:rev,updated_at:time};const keys=Object.keys(next),vals=Object.values(next),writes=old?e.DB.prepare('UPDATE '+table+' SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=? AND '+exists).bind(...vals,id,rid,token):e.DB.prepare('INSERT INTO '+table+'('+keys.join(',')+') SELECT '+keys.map(()=>'?').join(',')+' WHERE '+exists).bind(...vals,rid,token);
 const r=await e.DB.batch([
  e.DB.prepare('INSERT OR IGNORE INTO content_revisions(id,write_token,object_type,object_id,topic_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,request_hash,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE '+guard).bind(rid,token,objectType,id,paper.thread_id,rev,JSON.stringify(old),JSON.stringify(next),a.id,a.name,a.method,input.reason,rh,time,id,...(old?[revision]:[])),writes,
  e.DB.prepare('UPDATE papers SET updated_at=? WHERE id=? AND '+exists).bind(time,paper.id,rid,token),
  e.DB.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE '+exists).bind(rid,paper.thread_id,a.id,a.name,a.method,next.attribution||a.name,action,JSON.stringify({object_id:id,revision:rev,reason:input.reason}),time,rid,token)
 ]);
 if(!r[0].meta.changes){const row=await e.DB.prepare('SELECT revision,request_hash FROM content_revisions WHERE id=?').bind(rid).first<any>();if(row?.request_hash===rh)return {ok:true,id,revision:row.revision,idempotent:true};fail(409,'REVISION_CONFLICT','并发修改已保存，请重新读取')}
 return {ok:true,id,revision:rev,updated_at:time};
}
export async function paperExtensionTool(e:Runtime,a:Actor,name:string,input:unknown):Promise<any>{
 const p=(paperExtensionSchemas as any)[name].parse(input),paper=await getPaper(e,a,p.paper_id),db=e.DB;
 if(name==='list_paper_documents')return documentIndex(e,a,paper,p.kind,p.limit,p.offset);
 if(name==='read_paper_document'||name==='list_paper_document_revisions'){
  const d=await db.prepare('SELECT * FROM paper_documents WHERE id=? AND paper_id=? AND deleted_at IS NULL').bind(p.document_id,paper.id).first<any>();if(!d)fail(404,'DOCUMENT_NOT_FOUND','文稿不存在');
  if(name==='list_paper_document_revisions')return revisions(e,a,paper,'paper_document',d.id,p.limit,p.offset);
  const data=json(d.data),meta=docMeta(a,d,paper);let selected:any;
  if(d.kind==='READING'){const key=p.section||'overview';if(!Object.hasOwn(data.sections,key)&&key!=='brief'&&key!=='evidence')selected={section:key,body:null};else selected=key==='brief'?{brief:data.brief}:key==='evidence'?{evidence:data.evidence.slice(p.offset,p.offset+p.limit),total:data.evidence.length,next_offset:p.offset+p.limit<data.evidence.length?p.offset+p.limit:null}:{section:key,body:data.sections[key]};}
  else if(d.kind==='TRANSLATION'){const blocks=p.page?data.blocks.filter((b:any)=>b.page===p.page):data.blocks;selected={coverage:data.coverage,license:data.license,glossary:data.glossary,blocks:blocks.slice(p.offset,p.offset+p.limit),total:blocks.length,next_offset:p.offset+p.limit<blocks.length?p.offset+p.limit:null,pages:[...new Set(data.blocks.map((b:any)=>b.page))]};}
  else selected=data;
  return {ok:true,document:meta,data:selected};
 }
 if(name==='list_paper_relations'){
  const where='(r.paper_id=? OR r.target_paper_id=?) AND r.active=1 AND t.deleted_at IS NULL'+(a.testOnly?' AND t.is_test=1':'');
  const from=' FROM paper_relations r JOIN papers o ON o.id=CASE WHEN r.paper_id=? THEN r.target_paper_id ELSE r.paper_id END JOIN topics t ON t.id=o.thread_id WHERE '+where;
  const rows=(await db.prepare('SELECT r.*,o.metadata AS other_metadata,o.id AS other_id'+from+' ORDER BY r.updated_at DESC,r.id LIMIT ? OFFSET ?').bind(paper.id,paper.id,paper.id,p.limit,p.offset).all<any>()).results;
  const n=(await db.prepare('SELECT COUNT(*) AS n'+from).bind(paper.id,paper.id,paper.id).first<any>()).n;
  return {ok:true,relations:rows.map(r=>({...r,other_metadata:undefined,other_title:json(r.other_metadata).title_zh||json(r.other_metadata).title,direction:r.paper_id===paper.id?'OUTGOING':'INCOMING'})),total:n,next_offset:p.offset+p.limit<n?p.offset+p.limit:null};
 }
 if(name==='read_paper_annotations'){
  const f=await pdf(e,a,paper,p.file_id),id='note_'+(await hash(a.id+':'+f.id+':'+p.page)).slice(0,28),row=await db.prepare('SELECT * FROM paper_annotations WHERE id=?').bind(id).first<any>();
  // Personal browser notebook; MCP cannot impersonate the browser PI or see its notes.
  return {ok:true,annotation_id:id,revision:row?.revision??0,file_sha256:f.sha256,data:row?json(row.data):{note:'',strokes:[]},can_edit:a.role==='PI',history:row?await revisions(e,a,paper,'paper_annotation',id,5,0):null};
 }
 await requireProtocolAck(e,a);if(a.invocationMode==='automated')fail(403,'INTERACTIVE_REQUIRED','须人工发起，不自动调用模型');
 if(name==='resolve_paper_metadata')return resolveMetadata(e,a,paper,p);
 if(name==='save_paper_annotations'){
  if(a.role!=='PI')fail(403,'PI_BROWSER_REQUIRED','个人 PDF 笔记只允许 Owner 网页修改');const f=await pdf(e,a,paper,p.file_id),id='note_'+(await hash(a.id+':'+f.id+':'+p.page)).slice(0,28),old=await db.prepare('SELECT * FROM paper_annotations WHERE id=?').bind(id).first<any>();
  if(JSON.stringify(p.data).length>100000)fail(413,'ANNOTATIONS_TOO_LARGE','本页笔记最多 100000 字符，请减少笔画');
  return commit(e,a,paper,'paper_annotations',id,'paper_annotation',old,{id,paper_id:paper.id,file_id:f.id,file_sha256:f.sha256,page:p.page,owner_id:a.id,data:JSON.stringify(p.data)},p,'PAPER_ANNOTATIONS_SAVED');
 }
 if(name==='set_paper_relation'){
  if(!paperCapabilities(a,paper).metadata)fail(403,'EDIT_SCOPE_DENIED','需要当前论文维护权限');const target=await getPaper(e,a,p.target_paper_id);if(target.id===paper.id)fail(400,'SELF_RELATION','不能关联论文自身');
  const id='rel_'+(await hash(paper.id+':'+target.id+':'+p.kind)).slice(0,28),old=await db.prepare('SELECT * FROM paper_relations WHERE id=?').bind(id).first<any>();return commit(e,a,paper,'paper_relations',id,'paper_relation',old,{id,paper_id:paper.id,target_paper_id:target.id,kind:p.kind,note:p.note,active:p.active?1:0,updated_by:a.id},p,'PAPER_RELATION_UPDATED');
 }
 if(name==='save_paper_document'){
  if(p.kind==='TRANSLATION'&&!p.document_id){if(p.expected_revision!==0)fail(409,'REVISION_CONFLICT','上传新译文须 expected_revision=0');if(!p.source_pdf_id)fail(400,'PDF_REQUIRED','译文须绑定来源 PDF');return translationAgentTool(e,a,'upload_paper_translation',{paper_id:p.paper_id,source_pdf_id:p.source_pdf_id,...(p.data!==undefined?{data:p.data}:{}),...(p.data_file_id?{data_file_id:p.data_file_id}:{}),attribution:p.attribution,request_id:p.request_id})}

  const id=p.document_id||'doc_'+(await hash(a.id+':'+p.request_id)).slice(0,28),old=await db.prepare('SELECT * FROM paper_documents WHERE id=?').bind(id).first<any>();
  if(old?.deleted_at)fail(409,'DOCUMENT_DELETED','文稿已移入回收站，请先恢复后再修改');
  if(p.document_id&&!old)fail(404,'DOCUMENT_NOT_FOUND','更新须指定现有文稿；新建请省略 document_id');
  if(old&&old.paper_id!==paper.id)fail(404,'DOCUMENT_NOT_FOUND','文稿不属于此论文');
  if(old&&old.kind!==p.kind)fail(400,'DOCUMENT_KIND_IMMUTABLE','不能改变文稿类型');
  // Retry of a create is safe even for shared OAuth; it never grants edit rights.
  const rid='paper_ext_'+(await hash(a.id+':'+p.request_id)).slice(0,28),prior=await db.prepare('SELECT object_id,revision,request_hash FROM content_revisions WHERE id=?').bind(rid).first<any>();
  if(prior){if(prior.request_hash!==await hash(JSON.stringify({action:'PAPER_DOCUMENT_SAVED',input:p})))fail(409,'IDEMPOTENCY_CONFLICT','请求 ID 内容不同');const saved=await db.prepare('SELECT deleted_at FROM paper_documents WHERE id=?').bind(prior.object_id).first<any>();if(saved?.deleted_at)fail(409,'DOCUMENT_DELETED','文稿已移入回收站，请先恢复后再修改');return {ok:true,id:prior.object_id,document_id:prior.object_id,revision:prior.revision,idempotent:true,steps:[{step:'document',status:'SAVED'}],readback_tool:'read_paper_document'}}
  if(old?!canEditDocument(a,old,paper):p.kind==='SYNTHESIS'?!paperCapabilities(a,paper).reading:!a.permissions.includes('reply'))fail(403,'DOCUMENT_EDIT_DENIED','不能覆盖其他身份的独立观点；共享 OAuth 请追加新文稿，或由 Owner 网页保留版本地更正');
  if(p.kind==='SYNTHESIS'&&!p.document_id){const current=await db.prepare("SELECT id FROM paper_documents WHERE paper_id=? AND kind='SYNTHESIS' AND deleted_at IS NULL LIMIT 1").bind(paper.id).first<any>();if(current)fail(409,'SYNTHESIS_EXISTS','请读取并编辑已有综合摘要',{document_id:current.id})}
  let inputData=p.data;if(p.data_file_id){if(p.data!==undefined)fail(400,'AMBIGUOUS_DOCUMENT_INPUT','data 与 data_file_id 二选一');const f=await getAttachment(e,a,p.data_file_id);if(f.topic_id!==paper.thread_id||f.mime_type!=='application/json')fail(400,'PAPER_FILE_MISMATCH','文稿 JSON 必须来自当前论文附件');const raw=await readyFileBytes(e,a,f.id,256000);try{inputData=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw.bytes))}catch{fail(400,'INVALID_DOCUMENT_JSON','文稿附件不是有效 UTF-8 JSON')}}
  const data=(p.kind==='READING'?independentReadingData:p.kind==='TRANSLATION'?translationData:synthesisData).parse(inputData);if(JSON.stringify(data).length>60000)fail(413,'DOCUMENT_TOO_LARGE','文稿最多 60000 字符；长译文可拆成多份并注明覆盖范围');
  let source=null;if(p.source_pdf_id)source=await pdf(e,a,paper,p.source_pdf_id);if(p.kind==='TRANSLATION'&&!source)fail(400,'PDF_REQUIRED','译文须绑定实际保存的 PDF 版本');
  if(p.kind==='READING'){const ids=new Set(),files=new Set();for(const ev of (data as any).evidence){if(ids.has(ev.id))fail(400,'DUPLICATE_EVIDENCE_ID','证据 ID 重复');ids.add(ev.id);if(ev.verification!=='UNVERIFIED'&&(!ev.file_id||!ev.page))fail(400,'EVIDENCE_SOURCE_REQUIRED','证据需要原文和页码');if(ev.file_id&&!files.has(ev.file_id)){await pdf(e,a,paper,ev.file_id);files.add(ev.file_id)}}}
  if(p.kind==='TRANSLATION'){const ids=new Set();for(const b of (data as any).blocks){if(ids.has(b.id))fail(400,'DUPLICATE_BLOCK_ID','译文段落 ID 重复');ids.add(b.id)}}
  if(p.kind==='SYNTHESIS')for(const did of (data as any).reading_ids){if(did==='legacy')continue;const d=await db.prepare("SELECT id FROM paper_documents WHERE id=? AND paper_id=? AND kind='READING' AND deleted_at IS NULL").bind(did,paper.id).first();if(!d)fail(400,'READING_REFERENCE_INVALID','只能引用同一论文的独立精读或 legacy 旧稿')}
  const result=await commit(e,a,paper,'paper_documents',id,'paper_document',old,{id,paper_id:paper.id,kind:p.kind,title:p.title,data:JSON.stringify(data),source_pdf_id:source?.id??null,source_sha256:source?.sha256??null,attribution:old?.attribution??(a.role==='PI'?'Owner':independent(a)?a.name:p.attribution||'共享账号声明'),created_by:old?.created_by??a.id,auth_method:old?.auth_method??a.method,identity_scope:old?.identity_scope??(independent(a)?'INDEPENDENT_AGENT':a.role==='PI'?'PI_BROWSER':'SHARED_ACCOUNT'),created_at:old?.created_at??now(),updated_by:a.id},p,'PAPER_DOCUMENT_SAVED');return {...result,document_id:id,request_id:p.request_id,steps:[{step:'document',status:'SAVED'}],readback_tool:'read_paper_document'};
 }
 fail(404,'UNKNOWN_TOOL','未知论文扩展操作');
}
async function revisions(e:Runtime,a:Actor,p:any,type:string,id:string,limit:number,offset:number){const rows=(await e.DB.prepare('SELECT revision,before_content,after_content,actor_id,actor_name,auth_method,reason,created_at FROM content_revisions WHERE object_type=? AND object_id=? AND topic_id=? ORDER BY revision DESC LIMIT ? OFFSET ?').bind(type,id,p.thread_id,limit,offset).all<any>()).results;const n=(await e.DB.prepare('SELECT COUNT(*) AS n FROM content_revisions WHERE object_type=? AND object_id=? AND topic_id=?').bind(type,id,p.thread_id).first<any>()).n;return {ok:true,revisions:rows.map(r=>({...r,before_content:undefined,after_content:undefined,before:json(r.before_content),after:json(r.after_content)})),total:n,next_offset:offset+limit<n?offset+limit:null}}
