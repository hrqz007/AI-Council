import {readingCompletedAtSql} from './paper-reading-time';
import {toolErrorCategory,databaseFailureDetail} from './tool-error-diagnostic';
import {primaryTranslationStatements,wakeLinkedPrimary} from './auto-translation-enqueue';
import {checkPaperDelivery} from './paper-delivery';
import {topicFilePolicy} from './file-policy';
import {PAPER_LIBRARY_NAME} from './paper-library-info';
import {translationWorkflow} from './translation-agent';
import {failureReferences} from './failures';
import {paperSearchClause,likeLiteral,paperSearchMatches} from './paper-search';
import {documentIndex} from './paper-documents';
import {paperSchemas,paperMetadata,PAPER_SECTIONS,BRIEF_FIELDS} from './paper-contracts';
import {fail,hash,now,audit,getTopic,runTool,writeLimit,requireParticipants,type Actor,type Runtime} from './forum';
import {getAttachment,publicFile} from './attachments';
import {requireProtocolAck,protocolHint,PROTOCOL_TOPIC} from './protocol';
import {fetchPaperPdf} from './paper-fetch';
export {paperSchemas} from './paper-contracts';
const parse=(v:string)=>JSON.parse(v);
export function normalizePaperMetadata(input:any,source=''){
 const m=paperMetadata.parse(input);
 if(source){if(/^https:\/\//.test(source)){const u=new URL(source);if(u.hostname==='doi.org')m.doi ||= decodeURIComponent(u.pathname.slice(1));else if(['arxiv.org','export.arxiv.org'].includes(u.hostname))m.arxiv_id ||= u.pathname.replace(/^\/(abs|pdf)\//,'').replace(/\.pdf$/,'');m.official_url ||= source}else if(/^10\./.test(source))m.doi ||= source;else m.arxiv_id ||= source.replace(/^arxiv:/i,'')}
 m.doi=m.doi.trim().replace(/^https:\/\/(?:dx\.)?doi\.org\//i,'').replace(/^doi:\s*/i,'').toLowerCase();
 if(m.doi&&!/^10\.\d{4,9}\/[^\s]+$/.test(m.doi))fail(400,'INVALID_DOI','DOI 格式无效');
 m.arxiv_id=m.arxiv_id.trim().replace(/^https:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf)\//i,'').replace(/\.pdf$/i,'').replace(/^arxiv:/i,'');
 const match=m.arxiv_id.match(/v(\d+)$/);if(match){if(m.arxiv_version&&m.arxiv_version.replace(/^v/,'')!==match[1])fail(400,'ARXIV_VERSION_CONFLICT','arXiv ID 与版本不一致');m.arxiv_version='v'+match[1];m.arxiv_id=m.arxiv_id.slice(0,-match[0].length)}
 if(m.arxiv_id&&!/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})$/.test(m.arxiv_id))fail(400,'INVALID_ARXIV','arXiv ID 格式无效');
 if(m.arxiv_version){m.arxiv_version='v'+m.arxiv_version.replace(/^v/,'');if(!/^v[1-9]\d{0,3}$/.test(m.arxiv_version)||!m.arxiv_id)fail(400,'INVALID_ARXIV_VERSION','请指定有效的 arXiv ID 和版本')}
 if(m.arxiv_id){m.official_url ||= 'https://arxiv.org/abs/'+m.arxiv_id+m.arxiv_version;m.pdf_source_url ||= 'https://arxiv.org/pdf/'+m.arxiv_id+m.arxiv_version}
 if(m.doi)m.official_url ||= 'https://doi.org/'+m.doi;
 return {metadata:m,doi_key:m.doi?m.doi+(m.arxiv_version?'@'+m.arxiv_version:''):null,arxiv_key:m.arxiv_id?m.arxiv_id+'@'+(m.arxiv_version||'unspecified'):null};
}
export async function getPaper(e:Runtime,a:Actor,id:string){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');
 const p=await e.DB.prepare('SELECT '+readingCompletedAtSql+' AS reading_completed_at,p.*,t.is_test,t.attribution,t.deleted_at FROM papers p JOIN topics t ON t.id=p.thread_id WHERE p.id=? AND t.deleted_at IS NULL').bind(id).first<any>();
 if(!p||(a.testOnly&&!p.is_test))fail(404,'PAPER_NOT_FOUND','论文不存在或不可访问');return p;
}
export function paperCapabilities(a:Actor,p:any){const related=p.created_by===a.id||(a.method.startsWith('agent-key:')&&p.reader===a.name);return {metadata:a.invocationMode!=='automated'&&(a.role==='PI'||related&&a.permissions.includes('edit_topic')),reading:a.invocationMode!=='automated'&&(a.role==='PI'||related&&a.permissions.includes('edit_summary')),identity_scope:a.role==='CONNECTED_AI'?'SHARED_ACCOUNT':'AUTHENTICATED_PRINCIPAL'}}
function publicPaper(p:any){const {request_hash,doi_key,arxiv_key,deleted_at,metadata,...rest}=p;return {...rest,metadata:parse(metadata),upload_topic_id:p.thread_id,task_record:false}}
async function uniquePaper(e:Runtime,a:Actor,n:any,except=''){
 const found=await e.DB.prepare("SELECT id FROM papers WHERE id!=? AND ((doi_key IS NOT NULL AND doi_key=?) OR (arxiv_key IS NOT NULL AND arxiv_key=?) OR (json_extract(metadata,'$.doi')=? AND ?!='' AND (json_extract(metadata,'$.arxiv_version')='' OR ?=''))) LIMIT 1").bind(except,n.doi_key,n.arxiv_key,n.metadata.doi,n.metadata.doi,n.metadata.arxiv_version).first<any>();if(found){await getPaper(e,a,found.id);fail(409,'DUPLICATE_PAPER','论文标识与已有记录相同，请读取已有档案',{paper_id:found.id})}
}
async function asset(e:Runtime,a:Actor,p:any,id:string,pdf=false){const f=await getAttachment(e,a,id);if(f.topic_id!==p.thread_id||f.state!=='READY'||(pdf&&f.mime_type!=='application/pdf'))fail(400,'PAPER_FILE_MISMATCH','须使用该论文档案中 READY 的'+(pdf?' PDF':'附件'));return f}
const snapshot=(p:any)=>({metadata:parse(p.metadata),reader:p.reader,reading_state:p.reading_state,primary_pdf_id:p.primary_pdf_id,is_test:!!p.is_test});
async function readRecord(e:Runtime,p:any){return await e.DB.prepare('SELECT * FROM paper_readings WHERE id=?').bind(p.id).first<any>()}
const readingSnapshot=(r:any)=>({sections:r?parse(r.sections):{},brief:r?parse(r.brief):{},evidence:r?parse(r.evidence):[],source_pdf_id:r?.source_pdf_id??null});
export async function paperTaskReferences(e:Runtime,a:Actor,topic:string,includeTests=false){
 const rows=(await e.DB.prepare("SELECT p.id,p.metadata,p.reading_state,p.reader,p.updated_at,t.is_test,l.note FROM paper_task_links l JOIN papers p ON p.id=l.paper_id JOIN topics t ON t.id=p.thread_id WHERE l.topic_id=? AND l.active=1 AND t.deleted_at IS NULL"+(a.testOnly?' AND t.is_test=1':includeTests?'':' AND t.is_test=0')+' ORDER BY p.updated_at DESC LIMIT 100').bind(topic).all<any>()).results;
 return rows.map(r=>({...r,metadata:undefined,title:parse(r.metadata).title,title_zh:parse(r.metadata).title_zh}));
}
async function paperResponse(e:Runtime,a:Actor,p:any){
 const step=async<T>(phase:string,work:()=>Promise<T>)=>{try{return await work()}catch(error){console.error(JSON.stringify({event:'PAPER_READ_FAILED',phase,category:toolErrorCategory(error),database_detail:databaseFailureDetail(error)}));throw error}};
 const r=await step('reading',()=>readRecord(e,p)),files=(await step('attachments',()=>runTool(e,a,'list_attachments',{topic_id:p.thread_id,limit:100}))),assets=(await e.DB.prepare('SELECT * FROM paper_assets WHERE paper_id=? ORDER BY created_at,id').bind(p.id).all<any>()).results;
 const links=(await e.DB.prepare('SELECT l.topic_id,l.note,t.title,k.status,k.assignee FROM paper_task_links l JOIN topics t ON t.id=l.topic_id JOIN tasks k ON k.topic_id=t.id WHERE l.paper_id=? AND l.active=1 AND t.deleted_at IS NULL'+(a.testOnly?' AND t.is_test=1':'')+' ORDER BY t.updated_at DESC LIMIT 100').bind(p.id).all()).results;
 let primary=null;if(p.primary_pdf_id){try{primary=publicFile(await asset(e,a,p,p.primary_pdf_id,true))}catch{/* A recycled file remains referenced historically, but is not exposed. */}}
 const indexRow=await e.DB.prepare('SELECT revision,updated_at,data FROM paper_cards WHERE id=?').bind(p.id).first<any>();
 return {ok:true,delivery:await step('delivery',()=>checkPaperDelivery(e,a,p.id)),library_name:PAPER_LIBRARY_NAME,pdf_transfer:(await step('file_policy',()=>topicFilePolicy(e,a,p.thread_id))).capabilities,index_status:{card_revision:indexRow?.revision??0,updated_at:indexRow?.updated_at??null,curation_state:indexRow?parse(indexRow.data).curation_state:'NEEDS_BACKFILL',overview_url:'/?view=papers&section=overview',card_url:'/?view=papers&section=overview&card='+p.id,read_tool:'read_paper_card',maintain_tool:'save_paper_card',guide_tool:'get_paper_library_guide',guide_arguments:{section:'card'},next_step:'谁精读谁完成短卡、路线与归档；保存后 check_paper_delivery 并回读，残项仍由本篇精读者处理；不会自动把原摘要标为已整理或已复核'},translation_workflow:translationWorkflow,linked_failures:await step('failure_references',()=>failureReferences(e,a,'paper',p.id,!!p.is_test)),paper:publicPaper(p),document_index:await step('document_index',()=>documentIndex(e,a,p)),metadata_sources:(await e.DB.prepare('SELECT id,provider,source_url,fetched_at FROM paper_metadata_sources WHERE paper_id=? ORDER BY fetched_at DESC LIMIT 10').bind(p.id).all()).results,primary_pdf:primary,files:files.attachments,files_total:files.total,files_next_offset:files.next_offset,assets,linked_tasks:links,edit_permissions:paperCapabilities(a,p),reading:{revision:r?.revision??0,source_pdf_id:r?.source_pdf_id??null,updated_at:r?.updated_at??null,sections:Object.entries(PAPER_SECTIONS).map(([key,label])=>({key,label,available:!!(r&&parse(r.sections)[key])})),brief_available:!!(r&&Object.keys(parse(r.brief)).length)},notice:'精读是有版本的研究材料；作者报告、解读者推断与独立实测须区分。论文关联不复制任务记录，不授予执行权限。'};
}
export async function paperTool(e:Runtime,a:Actor,name:string,input:unknown):Promise<any>{
 const p=(paperSchemas as any)[name].parse(input??{}),db=e.DB;
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');
 if(name==='list_papers'){
  const where=['t.deleted_at IS NULL'],vals:any[]=[];if(a.testOnly||p.collection==='test')where.push('t.is_test=1');else if(p.collection==='research')where.push('t.is_test=0');
  for(const [key,expr] of [['author',"json_extract(p.metadata,'$.authors') LIKE ?"],['field',"json_extract(p.metadata,'$.fields') LIKE ?"]])if(p[key]){where.push(expr);vals.push('%'+p[key]+'%')}
  if(p.q?.trim()){where.push(paperSearchClause);vals.push(...Array(6).fill(likeLiteral(p.q.trim())))}
  for(const [key,col] of [['year',"json_extract(p.metadata,'$.year')"],['reading_state','p.reading_state'],['reader','p.reader']])if(p[key]){where.push(col+'=?');vals.push(p[key])}
  if(p.updated_since){where.push('p.updated_at>?');vals.push(p.updated_since)}
  if(p.task_id){await getTopic(db,a,p.task_id);where.push('EXISTS (SELECT 1 FROM paper_task_links l WHERE l.paper_id=p.id AND l.topic_id=? AND l.active=1)');vals.push(p.task_id)}
  const from=' FROM papers p JOIN topics t ON t.id=p.thread_id WHERE '+where.join(' AND '),n=(await db.prepare('SELECT COUNT(*) AS n'+from).bind(...vals).first<any>()).n;
  const rows=(await db.prepare('SELECT '+readingCompletedAtSql+' AS reading_completed_at,p.*,t.is_test,t.attribution'+from+' ORDER BY p.updated_at DESC,p.id LIMIT ? OFFSET ?').bind(...vals,p.limit,p.offset).all<any>()).results;
  return {ok:true,library_name:PAPER_LIBRARY_NAME,papers:await Promise.all(rows.map(async r=>({...publicPaper(r),...(p.q?.trim()?{search_matches:await paperSearchMatches(e,r,p.q.trim())}:{})}))),total:n,next_offset:p.offset+p.limit<n?p.offset+p.limit:null,team_protocol:await protocolHint(e,a)};
 }
 if(name==='create_paper'){
  if(!a.permissions.includes('create'))fail(403,'SCOPE_DENIED','缺少 create 权限');await requireProtocolAck(e,a);if(a.invocationMode==='automated')fail(403,'INTERACTIVE_REQUIRED','不自动批量入库');
  const id='paper_'+(await hash(a.id+':'+p.request_id)).slice(0,28),thread='paper_thread_'+id.slice(6),rh=await hash(JSON.stringify(p));let old=await db.prepare('SELECT request_hash FROM papers WHERE id=?').bind(id).first<any>();
  if(old){if(old.request_hash!==rh)fail(409,'IDEMPOTENCY_CONFLICT','相同请求 ID 内容不同');return {...await paperResponse(e,a,await getPaper(e,a,id)),paper_id:id,idempotent:true}}
  const n=normalizePaperMetadata(p.metadata,p.source_input);await uniquePaper(e,a,n);await requireParticipants(db,p.reader);await writeLimit(db,a);const time=now(),attr=a.role==='PI'?'Owner':a.role==='CONNECTED_AI'?(p.attribution||'Connected AI'):a.name;
  try{await db.batch([
   db.prepare("INSERT INTO topics(id,title,category_id,author_id,attribution,body,created_at,updated_at,is_test,request_hash) VALUES (?,?,'research',?,?,'论文讨论与附件容器；独立论文实体，不是科研任务。',?,?,?,?)").bind(thread,n.metadata.title,a.id,attr,time,time,a.testOnly||p.is_test?1:0,rh),
   db.prepare('INSERT INTO papers(id,thread_id,metadata,doi_key,arxiv_key,reader,created_by,created_at,updated_at,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(id,thread,JSON.stringify(n.metadata),n.doi_key,n.arxiv_key,p.reader,a.id,time,time,rh),
   db.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind('paper-create:'+id,thread,a.id,a.name,a.method,attr,'PAPER_CREATED',JSON.stringify({paper_id:id}),time)
  ])}catch(err){old=await db.prepare('SELECT request_hash FROM papers WHERE id=?').bind(id).first<any>();if(old?.request_hash!==rh){await uniquePaper(e,a,n);throw err}}
  return {...await paperResponse(e,a,await getPaper(e,a,id)),paper_id:id};
 }
 const paper=await getPaper(e,a,p.paper_id);
 if(name==='read_paper')return paperResponse(e,a,paper);
 if(name==='read_paper_discussion'){const result=await runTool(e,a,'read_topic',{topic_id:paper.thread_id,reply_limit:p.limit,reply_offset:p.offset,...(p.reply_id?{reply_id:p.reply_id}:{})});return {ok:true,paper_id:paper.id,...(result.read_state?{read_state:result.read_state}:{}),replies:result.replies,reply_attachments:result.reply_attachments,reply_attachment_pages:result.reply_attachment_pages,total:result.reply_total,offset:result.reply_offset,next_offset:result.next_reply_offset}}
 if(name==='post_paper_reply')return {...await runTool(e,a,'post_reply',{topic_id:paper.thread_id,body:p.body,reply_to_id:p.reply_to_id,attribution:p.attribution,request_id:p.request_id}),paper_id:paper.id};
 if(name==='list_paper_revisions'){
  const rows=(await db.prepare('SELECT revision,before_content,after_content,actor_id,actor_name,auth_method,reason,created_at FROM content_revisions WHERE object_type=? AND object_id=? ORDER BY revision DESC LIMIT ? OFFSET ?').bind(p.kind,paper.id,p.limit,p.offset).all<any>()).results,n=(await db.prepare('SELECT COUNT(*) AS n FROM content_revisions WHERE object_type=? AND object_id=?').bind(p.kind,paper.id).first<any>()).n;
  return {ok:true,paper_id:paper.id,kind:p.kind,revisions:rows.map(r=>({...r,before_content:undefined,after_content:undefined,before:parse(r.before_content),after:parse(r.after_content)})),total:n,next_offset:p.offset+p.limit<n?p.offset+p.limit:null};
 }
 const reading=await readRecord(e,paper);
 if(name==='read_paper_brief'||name==='read_paper_report'){
  const body=readingSnapshot(reading),meta={ok:true,paper_id:paper.id,reading_revision:reading?.revision??0,source_pdf_id:body.source_pdf_id,current_pdf_id:paper.primary_pdf_id,pdf_version_changed:!!body.source_pdf_id&&body.source_pdf_id!==paper.primary_pdf_id,updated_at:reading?.updated_at??null,updated_by:reading?.updated_by??null,trust_notice:'以下是有署名的解读材料，不等同独立复现；原文定位和版本必须核对。'};
  if(name==='read_paper_brief')return {...meta,brief:body.brief,available:!!Object.keys(body.brief).length};
  const evidence=p.evidence_id?body.evidence.filter((x:any)=>x.id===p.evidence_id):body.evidence;
  return {...meta,sections:Object.fromEntries(p.sections.map((key:string)=>[key,body.sections[key]??null])),section_index:PAPER_SECTIONS,evidence:evidence.slice(p.offset,p.offset+p.limit),evidence_total:evidence.length,next_offset:p.offset+p.limit<evidence.length?p.offset+p.limit:null};
 }
 await requireProtocolAck(e,a);if(a.invocationMode==='automated')fail(403,'INTERACTIVE_REQUIRED','此论文写入操作须人工发起；不创建后台循环');
 if(name==='fetch_paper_pdf'){if(!a.permissions.includes('reply'))fail(403,'SCOPE_DENIED','缺少文件上传权限');return fetchPaperPdf(e,a,paper,p)}
 const kind=name==='update_paper_reading'?'paper_reading':'paper',caps=paperCapabilities(a,paper);if(!(kind==='paper_reading'?caps.reading:caps.metadata))fail(403,'EDIT_SCOPE_DENIED','需相应编辑权限，且为档案创建认证主体或独立身份解读负责人；署名不授予权限');
 const primaryLink=name==='link_paper_attachment'&&p.make_primary;
 const translationAfterLink=async()=>primaryLink?{automatic_translation:await wakeLinkedPrimary(e,paper.id,p.attachment_id)}:{};
 const rid='paper_edit_'+(await hash(a.id+':'+p.request_id)).slice(0,28),rh=await hash(JSON.stringify({name,p})),previous=await db.prepare('SELECT revision,request_hash FROM content_revisions WHERE id=?').bind(rid).first<any>();if(previous){if(previous.request_hash!==rh)fail(409,'IDEMPOTENCY_CONFLICT','请求 ID 已用于不同修改');return {ok:true,paper_id:paper.id,revision:previous.revision,idempotent:true,...await translationAfterLink()}}
 const current=kind==='paper_reading'?(reading?.revision??0):paper.revision;if(current!==p.expected_revision)fail(409,'REVISION_CONFLICT','内容已更新，请重新读取并合并',{current_revision:current});
 const time=now(),token=crypto.randomUUID(),rev=current+1,exists="EXISTS (SELECT 1 FROM content_revisions WHERE id=? AND write_token='"+token+"')",changes:D1PreparedStatement[]=[];let before:any,after:any;
 if(kind==='paper_reading'){
  if(!p.sections&&!p.brief&&!p.evidence&&p.source_pdf_id===undefined)fail(400,'EMPTY_UPDATE','请提供需要修改的内容');before=readingSnapshot(reading);after={sections:{...before.sections,...p.sections},brief:{...before.brief,...p.brief},evidence:p.evidence??before.evidence,source_pdf_id:p.source_pdf_id===undefined?before.source_pdf_id:p.source_pdf_id};
  if(after.source_pdf_id)await asset(e,a,paper,after.source_pdf_id,true);
  if(JSON.stringify(after).length>60000)fail(413,'READING_TOO_LARGE','精读内容单版最多 60000 字符；详细材料请用附件');
  const ids=new Set(),files=new Set();for(const ev of after.evidence){if(ids.has(ev.id))fail(400,'DUPLICATE_EVIDENCE_ID','证据 ID 不得重复');ids.add(ev.id);if(ev.verification!=='UNVERIFIED'&&(!ev.file_id||!ev.page))fail(400,'EVIDENCE_SOURCE_REQUIRED','已核对或解释的证据须给出已保存的来源文件和页码');if(ev.file_id&&!files.has(ev.file_id)){await asset(e,a,paper,ev.file_id,true);files.add(ev.file_id)}}
  changes.push(db.prepare('INSERT INTO paper_readings(id,revision,sections,brief,evidence,source_pdf_id,updated_by,updated_at) SELECT ?,?,?,?,?,?,?,? WHERE '+exists+' ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,sections=excluded.sections,brief=excluded.brief,evidence=excluded.evidence,source_pdf_id=excluded.source_pdf_id,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(paper.id,rev,JSON.stringify(after.sections),JSON.stringify(after.brief),JSON.stringify(after.evidence),after.source_pdf_id,a.id,time,rid));
 }else{
  before=snapshot(paper);after={...before};
  if(name==='update_paper'){
   if(!p.metadata&&!p.reading_state&&p.reader===undefined&&p.is_test===undefined)fail(400,'EMPTY_UPDATE','请提供修改内容');const n=normalizePaperMetadata({...before.metadata,...p.metadata});await uniquePaper(e,a,n,paper.id);after.metadata=n.metadata;after.reading_state=p.reading_state??before.reading_state;after.reader=p.reader??before.reader;
   if(p.is_test!==undefined&&p.is_test!==before.is_test&&a.role!=='PI')fail(403,'CLASSIFICATION_DENIED','正式与测试的分类由 Owner 网页修改');after.is_test=p.is_test??before.is_test;await requireParticipants(db,after.reader);
   changes.push(db.prepare('UPDATE papers SET metadata=?,doi_key=?,arxiv_key=?,reading_state=?,reader=? WHERE id=? AND '+exists).bind(JSON.stringify(n.metadata),n.doi_key,n.arxiv_key,after.reading_state,after.reader,paper.id,rid));
   changes.push(db.prepare('UPDATE topics SET title=?,is_test=? WHERE id=? AND '+exists).bind(n.metadata.title,after.is_test?1:0,paper.thread_id,rid));
  }else if(name==='link_paper_task'){
   const target=await getTopic(db,a,p.topic_id);if(target.paper_id||target.failure_id||target.id===PROTOCOL_TOPIC)fail(400,'NOT_RESEARCH_TASK','只能关联独立科研任务，不能关联论文容器或团队协议');const lid=paper.id+':'+target.id,old=await db.prepare('SELECT * FROM paper_task_links WHERE id=?').bind(lid).first();before.link=old;after.link={topic_id:target.id,active:p.active,note:p.note};
   changes.push(db.prepare('INSERT INTO paper_task_links(id,paper_id,topic_id,active,note,updated_by,updated_at) SELECT ?,?,?,?,?,?,? WHERE '+exists+' ON CONFLICT(id) DO UPDATE SET active=excluded.active,note=excluded.note,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(lid,paper.id,target.id,p.active?1:0,p.note,a.id,time,rid));
  }else if(name==='link_paper_attachment'){
   if(primaryLink&&p.role!=='PDF')fail(400,'INVALID_PRIMARY_ROLE','主 PDF 的文件角色须为 PDF；补充资料请单独登记');
   const f=await asset(e,a,paper,p.attachment_id,p.role==='PDF'||p.make_primary);const aid=paper.id+':'+f.id,old=await db.prepare('SELECT * FROM paper_assets WHERE id=?').bind(aid).first<any>();if(old&&(old.role!==p.role||old.version_label!==p.version_label||old.source_url!==p.source_url))fail(409,'SOURCE_RECORD_IMMUTABLE','已保存来源和版本不可覆盖；新版本请上传新 file_id。显示名称与说明仍可编辑');before.asset=old;after.asset={attachment_id:f.id,role:p.role,version_label:p.version_label,source_url:p.source_url};
   changes.push(db.prepare('INSERT OR IGNORE INTO paper_assets(id,paper_id,attachment_id,role,version_label,source_url,created_by,created_at) SELECT ?,?,?,?,?,?,?,? WHERE '+exists).bind(aid,paper.id,f.id,p.role,p.version_label,p.source_url,a.id,time,rid));
   if(primaryLink){
    after.primary_pdf_id=f.id;
    changes.push(db.prepare("UPDATE papers SET primary_pdf_id=?,fetch_status='READY',fetch_error=NULL WHERE id=? AND "+exists).bind(f.id,paper.id,rid));
    changes.push(...await primaryTranslationStatements(e,a,paper,f,rid,token,time));
   }
  }else fail(404,'UNKNOWN_TOOL','未知论文操作');
 }
 await writeLimit(db,a);
 const guard=kind==='paper_reading'?reading?'EXISTS (SELECT 1 FROM paper_readings WHERE id=? AND revision=?)':'NOT EXISTS (SELECT 1 FROM paper_readings WHERE id=?)':'EXISTS (SELECT 1 FROM papers WHERE id=? AND revision=?)';const args=kind==='paper_reading'&&!reading?[paper.id]:[paper.id,current];
 let rs;try{rs=await db.batch([
  db.prepare('INSERT OR IGNORE INTO content_revisions(id,write_token,object_type,object_id,topic_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,request_hash,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE '+guard).bind(rid,token,kind,paper.id,paper.thread_id,rev,JSON.stringify(before),JSON.stringify(after),a.id,a.name,a.method,p.reason,rh,time,...args),...changes,
  db.prepare('UPDATE papers SET updated_at=?'+(kind==='paper'?',revision=?':'')+' WHERE id=? AND '+exists).bind(time,...(kind==='paper'?[rev]:[]),paper.id,rid),
  db.prepare('INSERT OR IGNORE INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE '+exists).bind(rid,paper.thread_id,a.id,a.name,a.method,a.name,name.toUpperCase(),JSON.stringify({paper_id:paper.id,revision:rev,reason:p.reason}),time,rid)
 ])}catch(err){if(name==='update_paper')await uniquePaper(e,a,normalizePaperMetadata(after.metadata),paper.id);throw err}
 if(!rs[0].meta.changes){const saved=await db.prepare('SELECT revision,request_hash FROM content_revisions WHERE id=?').bind(rid).first<any>();if(saved?.request_hash===rh)return {ok:true,paper_id:paper.id,revision:saved.revision,idempotent:true,...await translationAfterLink()};fail(409,'REVISION_CONFLICT','并发修改已保存；请重新读取和合并')}
 return {ok:true,paper_id:paper.id,kind,revision:rev,revision_id:rid,updated_at:time,...await translationAfterLink()};
}
