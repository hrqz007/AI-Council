import {safeOpenaiConfig} from './openai-translation-config';
import {z} from 'zod';
import {sourceWithPageContext} from './translation-source-context';
import {AGENT_ALIGNMENT,agentSourcePage} from './agent-translation-layout';
import {openTranslationPdf} from './translation-pdf-input';
import {fail,ForumError,hash,now,writeLimit,type Actor,type Runtime} from './forum';
import {getPaper} from './papers';
import {getAttachment} from './attachments';
import {readyFileBytes} from './file-resources';
import {requireProtocolAck} from './protocol';
import {translationOperation} from './paper-translation';
import {translationData} from './paper-extension-contracts';
import {TRANSLATION_LIMITS as L,translationLayout} from './translation-contracts';
const id=z.string().min(1).max(100);
const uploadedTranslationData=translationData.extend({blocks:translationData.shape.blocks.max(L.chunks),alignment:z.literal(AGENT_ALIGNMENT).optional(),source_sha256:z.string().regex(/^[a-f0-9]{64}$/).optional()});
export const translationAgentSchemas={
 get_paper_translation_source:z.object({paper_id:id,source_pdf_id:id,page:z.number().int().min(1).max(200),offset:z.number().int().min(0).max(100).default(0),limit:z.number().int().min(1).max(40).default(20)}).strict(),
 upload_paper_translation:z.object({paper_id:id,source_pdf_id:id,data:z.unknown().optional(),data_file_id:id.optional(),attribution:z.string().max(48).optional(),request_id:z.string().min(8).max(100)}).strict(),
 get_paper_translation:z.object({paper_id:id,job_id:id.optional(),page:z.number().int().min(1).max(200).optional(),offset:z.number().int().min(0).max(10000).default(0),limit:z.number().int().min(1).max(100).default(5)}).strict(),
};
import {translationWorkflow} from './translation-workflow';
export {translationWorkflow} from './translation-workflow';
const reader=(paper:string,job:string)=>'/reader?'+new URLSearchParams({paper,job}).toString();
export async function translationAgentTool(e:Runtime,a:Actor,name:string,input:unknown):Promise<any>{
 const p=(translationAgentSchemas as any)[name].parse(input);
 if(!a.permissions.includes('read')||a.testOnly)fail(403,'SCOPE_DENIED','当前凭据不能访问论文译文');
 if(name==='get_paper_translation_source'){
  const paper=await getPaper(e,a,p.paper_id),file=await getAttachment(e,a,p.source_pdf_id);
  if(file.topic_id!==paper.thread_id||file.state!=='READY'||file.mime_type!=='application/pdf')fail(400,'PAPER_FILE_MISMATCH','来源必须是当前论文已入库的 PDF');
  let pdf:any;
  try{
   pdf=await openTranslationPdf(e,a,file.id);
   if(pdf.numPages>200||p.page>pdf.numPages)fail(400,'TRANSLATION_PAGE_MISMATCH','来源 PDF 页数或请求页码超出范围');
   const source=await sourceWithPageContext(pdf,p.page);
   return {ok:true,paper_id:paper.id,source_pdf_id:file.id,source_sha256:file.sha256,pages:pdf.numPages,page:p.page,alignment:AGENT_ALIGNMENT,source_context:source.context,blocks:source.blocks.slice(p.offset,p.offset+p.limit),total_blocks:source.blocks.length,next_offset:p.offset+p.limit<source.blocks.length?p.offset+p.limit:null,api_calls:0,workflow:translationWorkflow,notice:source.blocks.length?'原文编号及位置已提取；请保持 id/page/source 原样，逐段填写 zh。':'未提取到可翻译英文；可能为扫描页或纯图表，请核对原 PDF，不能标为已完成翻译。'};
  }catch(err){if(err instanceof ForumError)throw err;fail(422,'PDF_SOURCE_FAILED','原文段落提取失败，未调用翻译 API')}finally{if(pdf)await pdf.destroy()}
 }
 if(name==='get_paper_translation'){
  const paper=await getPaper(e,a,p.paper_id),list=await translationOperation(e,a,'translation_list',{paper_id:paper.id});
  const chosen=p.job_id?list.jobs.find((j:any)=>j.id===p.job_id):list.jobs.find((j:any)=>j.file_id===paper.primary_pdf_id&&j.translation_mode==='UPLOADED')||list.jobs.find((j:any)=>j.file_id===paper.primary_pdf_id);
  if(p.job_id&&!chosen)fail(404,'TRANSLATION_NOT_FOUND','翻译任务不属于此论文');
  if(!chosen)return {ok:true,job:null,workflow:translationWorkflow,paid_translation_config:await safeOpenaiConfig(e)};
  const result=await translationOperation(e,a,'translation_read',{job_id:chosen.id,...(p.page?{page:p.page}:{}),offset:p.offset,limit:p.limit});
  return {...result,reader_url:reader(paper.id,chosen.id),workflow:translationWorkflow,paid_translation_config:await safeOpenaiConfig(e)};
 }
 if(!a.permissions.includes('reply'))fail(403,'SCOPE_DENIED','上传译文需要 reply 权限');
 await requireProtocolAck(e,a);if(a.invocationMode==='automated')fail(403,'INTERACTIVE_REQUIRED','请在用户发起的会话中上传译文');
 const paper=await getPaper(e,a,p.paper_id),file=await getAttachment(e,a,p.source_pdf_id);
 if(file.topic_id!==paper.thread_id||file.state!=='READY'||file.mime_type!=='application/pdf')fail(400,'PAPER_FILE_MISMATCH','来源必须是当前论文已入库的 PDF');
 if(file.size_bytes>L.pdf_bytes)fail(413,'TRANSLATION_PDF_TOO_LARGE','来源 PDF 最大 100 MB（100,000,000 字节）');
 if((p.data===undefined)===(!p.data_file_id))fail(400,'TRANSLATION_INPUT_REQUIRED','data 和 data_file_id 必须且只能提供一个');
 let raw=p.data;
 if(p.data_file_id){const f=await getAttachment(e,a,p.data_file_id);if(f.topic_id!==paper.thread_id||f.mime_type!=='application/json')fail(400,'PAPER_FILE_MISMATCH','译文 JSON 必须是当前论文附件');const bytes=await readyFileBytes(e,a,f.id,4*1024*1024);try{raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.bytes))}catch{fail(400,'INVALID_DOCUMENT_JSON','译文附件不是有效 UTF-8 JSON')}}
 // Accept AgentB's existing JSON license object without dropping provenance.
 const data=uploadedTranslationData.parse({...raw,license:typeof raw?.license==='object'?JSON.stringify(raw.license):raw?.license});
 if(new TextEncoder().encode(JSON.stringify(data)).length>4*1024*1024)fail(413,'TRANSLATION_TOO_LARGE','单份译文最多4 MiB');
 const ids=new Set();let priorPage=0;for(const b of data.blocks){if(ids.has(b.id)||b.page<priorPage||!b.source.trim())fail(400,'INVALID_TRANSLATION_BLOCKS','段落 ID 不可重复，须按 PDF 页码排序并保留英文原文');ids.add(b.id);priorPage=b.page}
 if(!data.alignment&&data.blocks.some(b=>data.blocks.filter(v=>v.page===b.page).length>20))fail(400,'TRANSLATION_PAGE_BLOCK_LIMIT','同页最多20段，请合并同页连续段落');
 if(data.alignment&&data.source_sha256!==file.sha256)fail(409,'TRANSLATION_SOURCE_CHANGED','逐段译文必须填写 get_paper_translation_source 返回的 source_sha256');
 const manifest=await hash(JSON.stringify({file_id:file.id,sha256:file.sha256,data,attribution:p.attribution||''}));
 const jobId='uploaded_'+(await hash(a.id+':'+p.request_id)).slice(0,28),db=e.DB;
 let job=await db.prepare('SELECT * FROM paper_translation_jobs WHERE id=?').bind(jobId).first<any>();
 if(job&&(job.manifest_sha256!==manifest||job.paper_id!==paper.id))fail(409,'IDEMPOTENCY_CONFLICT','同一 request_id 已用于不同译文，请使用新的请求 ID 创建修订版');
 await writeLimit(db,a);
 if(!job){
  let pdf:any;const layouts:any={};let pages=0;
  try{pdf=await openTranslationPdf(e,a,file.id);pages=pdf.numPages;if(pages>200)fail(413,'TRANSLATION_PAGE_LIMIT','单篇最多200页');if(data.blocks.some(b=>b.page>pages))fail(400,'TRANSLATION_PAGE_MISMATCH','译文页码超出来源 PDF');
   for(let page=1;page<=pages;page++){
    const pg=await pdf.getPage(page),base=pg.getViewport({scale:1}),scale=Math.min(2,1600/base.width,Math.sqrt(3000000/(base.width*base.height))),view=pg.getViewport({scale}),width=Math.ceil(view.width),height=Math.ceil(view.height),provided=data.blocks.map((b,ordinal)=>({b,ordinal})).filter(v=>v.b.page===page);
    if(data.alignment&&provided.length){
     const source=agentSourcePage(await pg.getTextContent(),view,page,scale);
     if(source.blocks.length!==provided.length||provided.some(({b},i)=>b.id!==source.blocks[i].id||b.source!==source.blocks[i].source))fail(409,'TRANSLATION_ALIGNMENT_MISMATCH','第 '+page+' 页的编号/原文/段落数量不匹配，请重新获取本页全部原文编号；不要合并整页。');
     layouts[page]=translationLayout.parse({...source.layout,regions:source.layout.regions.map(r=>({...r,ordinals:r.ordinals.map(i=>provided[i].ordinal)}))});
    }else layouts[page]=translationLayout.parse({page,width,height,scale,regions:[{x:0,y:0,width,height,ordinals:provided.map(v=>v.ordinal)}]});
    pg.cleanup();
   }
  }catch(e){if(e instanceof ForumError)throw e;fail(422,'PDF_GEOMETRY_FAILED','无法读取来源 PDF 的页码或尺寸，未调用翻译 API')}finally{if(pdf)await pdf.destroy()}
  const covered=[...new Set(data.blocks.map(b=>b.page))];layouts._import={coverage:data.coverage,covered_pages:covered,untranslated_pages:Array.from({length:pages},(_,i)=>i+1).filter(n=>!covered.includes(n)),attribution:a.role==='PI'?'Owner':a.method.startsWith('agent-key:')?a.name:p.attribution||'共享账号声明',api_calls:0,alignment:data.alignment?'paragraph':'page',source_notice:data.alignment?'编号、英文与 PDF 原文区域已核对；译文含义由上传者负责。图表跨区时显示会合并相邻区域。':'旧格式仅按页关联；未建立段落位置对应，需按最新 workflow 整理并另存逐段版。'};
  const time=now();await db.prepare("INSERT OR IGNORE INTO paper_translation_jobs(id,paper_id,file_id,source_sha256,manifest_sha256,layout_json,layout_sha256,model,prompt_version,state,pages,total_chunks,total_characters,empty_pages,created_by,auth_method,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'agent-supplied','en-zh-layout-2','IMPORTING',?,?,?,'[]',?,?,?,?)").bind(jobId,paper.id,file.id,file.sha256,manifest,JSON.stringify(layouts),await hash(JSON.stringify(layouts)),pages,data.blocks.length,data.blocks.reduce((n,b)=>n+b.source.length,0),a.id,a.method,time,time).run();
  job=await db.prepare('SELECT * FROM paper_translation_jobs WHERE id=?').bind(jobId).first<any>();if(job.manifest_sha256!==manifest)fail(409,'IDEMPOTENCY_CONFLICT','并发提交内容不同，已有译文保留');
 }
 const savedRows=(await db.prepare('SELECT ordinal FROM paper_translation_chunks WHERE job_id=? AND state=\'DONE\' ORDER BY ordinal').bind(jobId).all<any>()).results,saved=new Set(savedRows.map(r=>r.ordinal));
 const batch=data.blocks.map((b,ordinal)=>({b,ordinal})).filter(r=>!saved.has(r.ordinal)).slice(0,20),meta=JSON.parse(job.layout_json)._import;
 for(const {b,ordinal} of batch){
  const chunkId=jobId+':'+ordinal,documentId='document_'+(await hash('translation:'+chunkId)).slice(0,28),rid='translation-upload:'+chunkId,time=now();
  const content={coverage:data.coverage,license:data.license,blocks:[b],glossary:ordinal===0?data.glossary:[]},doc={id:documentId,paper_id:paper.id,kind:'TRANSLATION',title:'上传译文｜第 '+b.page+' 页 · '+(b.heading||b.id),data:JSON.stringify(content),source_pdf_id:file.id,source_sha256:file.sha256,revision:1,attribution:meta.attribution,created_by:a.id,auth_method:a.method,identity_scope:a.role==='PI'?'PI_BROWSER':a.method.startsWith('agent-key:')?'INDEPENDENT_AGENT':'SHARED_ACCOUNT',created_at:time,updated_by:a.id,updated_at:time};
  await db.batch([
   db.prepare('INSERT OR IGNORE INTO paper_documents('+Object.keys(doc).join(',')+') VALUES ('+Object.keys(doc).map(()=>'?').join(',')+')').bind(...Object.values(doc)),
   db.prepare("INSERT OR IGNORE INTO paper_translation_chunks(id,job_id,ordinal,page,source,source_sha256,zh,glossary,state,attempts,input_tokens,output_tokens,document_id,updated_at) VALUES (?,?,?,?,?,?,?,?,'DONE',0,0,0,?,?)").bind(chunkId,jobId,ordinal,b.page,b.source,await hash(b.source),b.zh,JSON.stringify(data.glossary),documentId,time),
   db.prepare('INSERT OR IGNORE INTO content_revisions(id,write_token,object_type,object_id,topic_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,request_hash,created_at) VALUES (?,?,?,?,?,1,?,?,?,?,?,?,?,?)').bind(rid,rid,'paper_document',documentId,paper.thread_id,'null',JSON.stringify(doc),a.id,a.name,a.method,'上传已完成译文；未调用翻译 API',manifest,time),
   db.prepare('INSERT OR IGNORE INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(rid,paper.thread_id,a.id,a.name,a.method,meta.attribution,'TRANSLATION_UPLOADED',JSON.stringify({job_id:jobId,file_id:file.id,source_sha256:file.sha256,ordinal,page:b.page,api_calls:0,manifest_sha256:manifest}),time)
  ]);
 }
 const completed=(await db.prepare("SELECT COUNT(*) AS n FROM paper_translation_chunks WHERE job_id=? AND state='DONE'").bind(jobId).first<any>()).n,done=completed===data.blocks.length;
 await db.batch([db.prepare('UPDATE paper_translation_jobs SET state=?,updated_at=? WHERE id=?').bind(done?'COMPLETED':'IMPORTING',now(),jobId),db.prepare('UPDATE papers SET updated_at=? WHERE id=?').bind(now(),paper.id)]);
 const firstDocument='document_'+(await hash('translation:'+jobId+':0')).slice(0,28);
 return {ok:true,id:firstDocument,document_id:firstDocument,idempotent:batch.length===0,job_id:jobId,paper_id:paper.id,translation_mode:'UPLOADED',alignment:meta.alignment,completed,total_chunks:data.blocks.length,coverage:meta.coverage,covered_pages:meta.covered_pages,untranslated_pages:meta.untranslated_pages,api_calls:0,charged_upper_usd:0,reader_url:reader(paper.id,jobId),next_action:done?'SAVED':'CONTINUE_UPLOAD',workflow:translationWorkflow,notice:done?(meta.alignment==='paragraph'?'已保存逐段对照；原文编号及位置已核对，未调用翻译 API。':'已保存按页对照；尚未建立段落位置对应，按 workflow 另存逐段版。'):'本批已保存20段，请原样重试相同参数和 request_id 继续上传；不会重复写入或调用翻译 API。'};
}
