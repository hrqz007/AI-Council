import {deliverySchemas,deliveryNotes} from './paper-delivery-contracts';
import {CARD_FIELDS,cardData} from './paper-index-contracts';
import {PAPER_SECTIONS} from './paper-contracts';
import {specific,fixedVersion,contentState,chapterContentState,CHAPTER_STATE_LABELS} from './paper-content-quality';
import {evidenceSummary} from './paper-evidence-summary';
import {getPaper,paperCapabilities} from './papers';
import {fail,hash,now,writeLimit,type Runtime,type Actor} from './forum';
import {requireProtocolAck} from './protocol';
const parse=(v:string)=>JSON.parse(v);
export async function checkPaperDelivery(e:Runtime,a:Actor,paperId:string){
 const p=await getPaper(e,a,paperId),db=e.DB;
 const [reading,card,notes,documents,routes,protocol]=await Promise.all([
  db.prepare('SELECT * FROM paper_readings WHERE id=?').bind(p.id).first<any>(),
  db.prepare('SELECT * FROM paper_cards WHERE id=?').bind(p.id).first<any>(),
  db.prepare("SELECT * FROM paper_delivery_records WHERE id=?").bind(p.id+':notes').first<any>(),
  db.prepare("SELECT id,revision,attribution,created_by,source_pdf_id,data,updated_at FROM paper_documents WHERE paper_id=? AND kind='READING' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 50").bind(p.id).all<any>(),
  db.prepare("SELECT r.id,r.data,r.revision FROM paper_route_members m JOIN paper_routes r ON r.id=m.route_id WHERE m.paper_id=? AND r.collection=?").bind(p.id,p.is_test?'test':'research').all<any>(),
  db.prepare('SELECT pv.version,pv.sha256 FROM protocol_versions pv JOIN team_protocol tp ON tp.active_version=pv.version WHERE tp.id=\'team\'').first<any>()
 ]);
 const n=notes?parse(notes.data):deliveryNotes.parse({}),c=card?parse(card.data):cardData.parse({}),sections=reading?parse(reading.sections):{},ev=reading?parse(reading.evidence):[],owner=p.reader||null;
 const checks:any[]=[];
 const add=(key:string,label:string,complete:boolean,reason:string,tool:string,extra:any={})=>checks.push({key,label,state:complete?'SAVED':'MISSING',complete,reason:complete?'已实际回读结构；不代表科学核实':reason,responsible_reader:owner,next_tool:tool,...extra});
 const inspectChapters=(body:Record<string,unknown>)=>Object.entries(PAPER_SECTIONS).map(([key,label])=>{const state=chapterContentState(body[key]);return {key,label,state,reason:CHAPTER_STATE_LABELS[state]}});
 const chapterChecks=inspectChapters(sections);
 add('reading','九章精读正文',chapterChecks.every(x=>x.state==='SPECIFIC'),'缺少正文、仅有占位文字或仅指向别处；已有正文保留','update_paper_reading',{chapters:chapterChecks,revision:reading?.revision??0});
 const fields=Object.entries(CARD_FIELDS).map(([key,label])=>({key,label,state:contentState(c[key])}));
 add('card','短卡七项',!!card&&fields.every(x=>x.state==='SPECIFIC'),'填写本篇具体内容或有依据的未知说明；不能仅填待补充','save_paper_card',{fields,revision:card?.revision??0,curation_state:c.curation_state});
 const active=routes.results.filter(r=>parse(r.data).active);
 add('route','有效路线关联',active.length>0,'分页读完全部有效路线，匹配；无合适路线由本篇精读者查重后新建','list_paper_routes',{routes:active.map(r=>({id:r.id,revision:r.revision})),inactive_route_ids:routes.results.filter(r=>!parse(r.data).active).map(r=>r.id)});
 add('provenance','来源类别、固定版本与说明',c.record_kind!=='UNKNOWN'&&specific(c.provenance)&&!!(fixedVersion(c.paper_version)||c.source_pdf_id),'补齐来源类别、具体来源说明及固定版本；不要编造','save_paper_card');
 const docs=documents.results.map(d=>{const data=parse(d.data),chapters=inspectChapters(data.sections||{});return {id:d.id,revision:d.revision,attribution:d.attribution,created_by:d.created_by,source_pdf_id:d.source_pdf_id,updated_at:d.updated_at,chapters,missing_sections:chapters.filter(c=>c.state!=='SPECIFIC').map(c=>c.key)}});
 const readerDocs=docs.filter(d=>owner?d.attribution===owner:d.created_by===reading?.updated_by);
 add('document','本篇精读者的独立 READING 文稿',readerDocs.some(d=>!d.missing_sections.length),'未匹配到本篇负责人的完整独立九章；先复核已有文稿署名和章节，不能直接重复创建或越权覆盖','list_paper_documents',{documents:docs,documents_limit:50,may_have_more:docs.length===50,authorship_notice:'attribution 仅用于展示责任，不授予编辑权限'});
 add('evidence','已保存证据记录',ev.length>0,'证据尚未保存；未核实项需说明待核来源，保存记录不代表证据真实','update_paper_reading',evidenceSummary(ev));
 const ids=[...new Set([p.primary_pdf_id,c.source_pdf_id,...n.required_attachment_ids,...ev.map((x:any)=>x.file_id)].filter(Boolean))] as string[];
 const readFiles=async()=>{const rows:any[]=[];for(let offset=0;offset<ids.length;offset+=75){const part=ids.slice(offset,offset+75);rows.push(...(await db.prepare('SELECT f.id,f.topic_id,f.reply_id,f.state,f.size_bytes,f.sha256,f.metadata_revision,f.mime_type,f.deleted_at,EXISTS(SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.topic_id=f.topic_id AND r.deleted_at IS NULL) AS reply_valid FROM attachments f WHERE f.topic_id=? AND f.id IN ('+part.map(()=>'?').join(',')+')').bind(p.thread_id,...part).all<any>()).results)}return rows};
 const files=await readFiles();
 const usable=(f:any)=>f&&f.topic_id===p.thread_id&&f.state==='READY'&&!f.deleted_at;
 const pdf=files.find(f=>f.id===p.primary_pdf_id),hasPdf=usable(pdf)&&pdf.mime_type==='application/pdf';
 const sourceException=specific(n.source_reason)&&n.alternative_sources.some(specific);
 const internalExemption=c.record_kind==='INTERNAL_REPORT'&&n.source_status==='NOT_REQUIRED'&&sourceException;
 add('source','原文来源归档',!!hasPdf||internalExemption,sourceException?n.source_reason:'未取得合法 PDF 时，请记录具体原因与已有替代来源，不填造归档成功','save_paper_delivery_notes',{source_status:n.source_status,source_reason:n.source_reason,alternative_sources:n.alternative_sources,explained:sourceException,primary_pdf:hasPdf?pdf:null,original_bytes_received:'NOT_VERIFIED_BY_THIS_CHECK',user_page_visibility:'NOT_VERIFIED_BY_THIS_CHECK'});
 const attachmentResults=ids.map(id=>{const f=files.find(x=>x.id===id);return {id,ready:!!usable(f),reply_id:f?.reply_id??null,size_bytes:f?.size_bytes??null,sha256:f?.sha256??null,correct_reply:!!usable(f)&&!!f.reply_valid&&(!n.expected_reply_id||f.reply_id===n.expected_reply_id)}});
 add('attachment','附件 READY 与回复归属',attachmentResults.every(x=>x.ready&&x.correct_reply),'使用原文件 ID 绑定本篇正确回复；不可重传替换原件','attach_to_reply',{expected_reply_id:n.expected_reply_id,files:attachmentResults});
 const fixed=files.find(f=>f.id===c.source_pdf_id),sourceChanged=!!card&&(card.metadata_revision!==p.revision||!!c.source_pdf_id&&(!usable(fixed)||fixed.sha256!==card.source_sha256||c.source_pdf_id!==p.primary_pdf_id)||(reading?.updated_at||'')>card.updated_at||docs.some(d=>d.updated_at>card.updated_at));
 add('source_review','来源变化复核',!sourceChanged,'来源、元数据或精读在短卡后更新，需本篇精读者核对后保存合并后的短卡','read_paper_card');
 add('reported_failures','已报告失败步骤',n.step_issues.length===0,'保留已成功成果，依据 incident 和回读结果恢复失败步骤；解决后更新交付说明','save_paper_delivery_notes',{issues:n.step_issues});
 add('owner','精读负责人',!!owner,'尚未指定精读负责人；署名不代替授权','read_paper');
 const latest=await db.prepare('SELECT p.revision,p.updated_at,(SELECT revision FROM paper_cards WHERE id=p.id) AS card_revision,(SELECT revision FROM paper_readings WHERE id=p.id) AS reading_revision,(SELECT revision FROM paper_delivery_records WHERE id=?) AS notes_revision FROM papers p WHERE p.id=?').bind(p.id+':notes',p.id).first<any>();
 const currentRoutes=(await db.prepare('SELECT r.id,r.revision FROM paper_route_members m JOIN paper_routes r ON r.id=m.route_id WHERE m.paper_id=? ORDER BY r.id').bind(p.id).all<any>()).results,currentFiles=await readFiles(),routeSignature=(rows:any[])=>JSON.stringify(rows.map(r=>({id:r.id,revision:r.revision})).sort((a,b)=>a.id.localeCompare(b.id))),fileSignature=(rows:any[])=>JSON.stringify([...rows].sort((a,b)=>a.id.localeCompare(b.id)));
 const stable=routeSignature(currentRoutes)===routeSignature(routes.results)&&fileSignature(currentFiles)===fileSignature(files)&&latest.revision===p.revision&&latest.updated_at===p.updated_at&&(latest.card_revision??0)===(card?.revision??0)&&(latest.reading_revision??0)===(reading?.revision??0)&&(latest.notes_revision??0)===(notes?.revision??0);
 if(!stable)add('concurrent_change','检查期间有并发更新',false,'本次读数可能来自不同版本，请重新检查；不会写回任何状态','check_paper_delivery');
 return {ok:true,consistency:{stable,reading_revision:reading?.revision??0,card_revision:card?.revision??0},paper_id:p.id,check_version:'delivery-v1.1',observed_at:now(),protocol,notes_revision:notes?.revision??0,metadata_revision:p.revision,responsible_reader:owner,owner_policy:'谁精读谁交付；平台仅检查和支持恢复，不默认转交助手或用户',status:checks.every(x=>x.complete)?'STRUCTURALLY_COMPLETE':'INCOMPLETE',checks,missing:checks.filter(x=>!x.complete).map(x=>x.key),independent_states:{reading:p.reading_state,card:c.curation_state,source:hasPdf?'PDF_ARCHIVED':internalExemption?'EXPLAINED_NOT_REQUIRED':sourceException?'EXPLAINED_UNAVAILABLE':'MISSING',scientific_review:c.review_state},can_edit:paperCapabilities(a,p).reading,notice:'结构完整性不是科学真实性审查；不改变精读/候选/短卡/科学复核状态。不验证使用方接收原字节或登录后可见性。',url:'/?paper='+p.id+'&tab=delivery'};
}
export async function paperDeliveryTool(e:Runtime,a:Actor,name:string,input:unknown):Promise<any>{
 const v=(deliverySchemas as any)[name].parse(input??{});if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');
 if(name==='check_paper_delivery')return checkPaperDelivery(e,a,v.paper_id);
 const p=await getPaper(e,a,v.paper_id),draft=name.endsWith('_draft'),kind=draft?'draft':'notes',id=draft?p.id+':draft:'+(await hash(a.id+':'+v.draft_key)).slice(0,28):p.id+':notes';
 const old=await e.DB.prepare('SELECT * FROM paper_delivery_records WHERE id=?').bind(id).first<any>();
 const canDraft=a.invocationMode!=='automated'&&(paperCapabilities(a,p).reading||a.permissions.includes('reply'));
 if(draft&&!canDraft)fail(403,'EDIT_SCOPE_DENIED','草稿仅当前真实编辑主体可读写');
 if(name.startsWith('read_'))return {ok:true,id,paper_id:p.id,revision:old?.revision??0,updated_at:old?.updated_at??null,data:old?parse(old.data):draft?null:deliveryNotes.parse({}),can_edit:paperCapabilities(a,p).reading};
 await requireProtocolAck(e,a);if(!(draft?canDraft:paperCapabilities(a,p).reading))fail(403,'EDIT_SCOPE_DENIED','沿用论文真实编辑权限');
 if(JSON.stringify(v.data).length>65000)fail(413,'DRAFT_TOO_LARGE','交付草稿最多65000字符；大文稿用现有私有附件保存，草稿记录 data_file_id');
 if(!draft){
  if(v.data.expected_reply_id&&!await e.DB.prepare('SELECT id FROM replies WHERE id=? AND topic_id=? AND deleted_at IS NULL').bind(v.data.expected_reply_id,p.thread_id).first())fail(400,'REPLY_TOPIC_MISMATCH','回复必须属于本篇论文');
  for(const fid of v.data.required_attachment_ids)if(!await e.DB.prepare('SELECT id FROM attachments WHERE id=? AND topic_id=? AND deleted_at IS NULL').bind(fid,p.thread_id).first())fail(400,'PAPER_FILE_MISMATCH','必需附件必须属于本篇论文');
 }
 const rid='delivery_'+(await hash(a.id+':'+v.request_id)).slice(0,28),rh=await hash(JSON.stringify({name,v})),saved=await e.DB.prepare('SELECT request_hash,revision FROM content_revisions WHERE id=?').bind(rid).first<any>();
 if(saved){if(saved.request_hash!==rh)fail(409,'IDEMPOTENCY_CONFLICT','同一请求 ID 已用于不同内容');return {ok:true,id,revision:saved.revision,idempotent:true}}
 if((old?.revision??0)!==v.expected_revision)fail(409,'REVISION_CONFLICT','请读取新版本并保留原草稿后合并',{current_revision:old?.revision??0});
 await writeLimit(e.DB,a);const revision=v.expected_revision+1,time=now(),token=crypto.randomUUID(),after={id,paper_id:p.id,kind,owner_id:draft?a.id:'',data:JSON.stringify(v.data),revision,updated_by:a.id,updated_at:time},gate='EXISTS(SELECT 1 FROM content_revisions WHERE id=? AND write_token=?)',cols=Object.keys(after);
 const result=await e.DB.batch([
  e.DB.prepare('INSERT OR IGNORE INTO content_revisions(id,write_token,object_type,object_id,topic_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,request_hash,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE COALESCE((SELECT revision FROM paper_delivery_records WHERE id=?),0)=?').bind(rid,token,'paper_delivery_'+kind,id,p.thread_id,revision,JSON.stringify(old),JSON.stringify(after),a.id,a.name,a.method,v.reason,rh,time,id,v.expected_revision),
  e.DB.prepare('INSERT INTO paper_delivery_records('+cols.join(',')+') SELECT '+cols.map(()=>'?').join(',')+' WHERE '+gate+' ON CONFLICT(id) DO UPDATE SET data=excluded.data,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(...Object.values(after),rid,token),
  e.DB.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE '+gate).bind(rid,p.thread_id,a.id,a.name,a.method,a.name,name,JSON.stringify({id,revision}),time,rid,token)
 ]);
 if(!result[0].meta.changes){const latest=await e.DB.prepare('SELECT request_hash,revision FROM content_revisions WHERE id=?').bind(rid).first<any>();if(latest?.request_hash===rh)return {ok:true,id,revision:latest.revision,idempotent:true};fail(409,'REVISION_CONFLICT','并发更新，请重读并合并；草稿保留')}
 return {ok:true,id,revision,updated_at:time,steps:[{step:kind,status:'SAVED'}],readback_tool:draft?'read_paper_delivery_draft':'read_paper_delivery_notes'};
}
