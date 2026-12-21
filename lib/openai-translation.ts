import {classifyTranslationSource} from './auto-translation-language';
import {translationSourceInfo} from './translation-source-info';
import {automaticConsent,autoTranslationPolicy,uploadTranslationService} from './auto-translation-policy';
import {openTranslationPdf} from './translation-pdf-input';
import {audit,fail,ForumError,hash,now,sameOrigin,type Actor,type Runtime} from './forum';
import {getPaper} from './papers';
import {getAttachment} from './attachments';
import {agentSourcePage} from './agent-translation-layout';
import {sourceWithPageContext,contextForBlock,isPdfExtractionFailure} from './translation-source-context';
import {translationKey} from './translation-config';
import {openaiConfig,safeOpenaiConfig,saveOpenaiConfig} from './openai-translation-config';
import {oaSchemas,OA_LIMITS as L,OA_AUTO_SEGMENTS,OA_PRICES,OA_PROMPT,OA_LEGACY_PROMPT,OA_NOTICE} from './openai-translation-contracts';
import {responsePayload,estimate,usageCost,validatedResult,storedResultInspection,OA_VALIDATION,openaiRequest,openaiFileLines,oaJSON,OpenAITransportError} from './openai-translation-provider';
const TERMINAL=['COMPLETED','PARTIAL','FAILED','CANCELLED','EXPIRED'];
const REMOTE_TERMINAL=['completed','failed','cancelled','expired'];
// Content-local failures remain visible and are never silently retried.
const CONTINUATION_POLICY='skip-unresolved-v1';
const serviceStops=new Set(['OPENAI_HTTP_401','OPENAI_HTTP_402','OPENAI_HTTP_403','OPENAI_HTTP_404','OPENAI_INSUFFICIENT_QUOTA','OPENAI_REDIRECT_BLOCKED','OPENAI_PATH_REJECTED']);
const parse=(v:string)=>JSON.parse(v);
export const unreadableSource=(text:string)=>/[\u0001-\u0008\u000b\u000c\u000e-\u001f\uFFFD\uFFF9-\uFFFB]/.test(text);
const sourceIncomplete=(r:any)=>parse(r.config).warnings?.some((w:any)=>['NO_TEXT','BLOCKED_SOURCE','PAGE_EXTRACTION_FAILED'].includes(w.code))===true;
async function run(e:Runtime,a:Actor,id:string){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');
 const r=await e.DB.prepare('SELECT * FROM openai_translation_runs WHERE id=?').bind(id).first<any>();
 if(!r)fail(404,'TRANSLATION_NOT_FOUND','翻译任务不存在');
 // Validate the immutable source snapshot in one round trip, including the
 // paper/topic and any reply attachment visibility that getAttachment checks.
 const valid=await e.DB.prepare("SELECT COUNT(*) AS n FROM json_each(?,'$.selections') s JOIN papers p ON p.id=json_extract(s.value,'$.paper_id') JOIN topics t ON t.id=p.thread_id AND t.deleted_at IS NULL JOIN attachments f ON f.id=json_extract(s.value,'$.file_id') AND f.topic_id=p.thread_id AND f.deleted_at IS NULL AND f.state='READY' AND f.sha256=json_extract(s.value,'$.sha256') LEFT JOIN replies q ON q.id=f.reply_id AND q.topic_id=f.topic_id AND q.deleted_at IS NULL WHERE (f.reply_id IS NULL OR q.id IS NOT NULL) AND (?=0 OR t.is_test=1)").bind(r.config,a.testOnly?1:0).first<any>();
 if(valid.n!==parse(r.config).selections.length)fail(409,'TRANSLATION_SOURCE_CHANGED','原PDF版本不可用；旧译文仍保留');
 return r;
}
const readerId=(r:string,p:string)=>r+':'+p.slice(6);
const errorMessage=(code:string)=>({SOURCE_EMPTY:'所选范围均未能提取可翻译文字，已记录待核页；未调用模型。',TRANSLATION_SEGMENT_LIMIT:'所选内容超过当前处理容量，已停止此草稿并保留已提取数据；请缩小范围另建任务，不能重复继续同一步。',OPENAI_HTTP_401:'OpenAI认证失败，请核对网站单独保存的API Key；已停止新增调用。',OPENAI_HTTP_402:'OpenAI返回付款或余额错误，已停止；不会自动充值或更换模型。',OPENAI_HTTP_403:'OpenAI拒绝当前账户权限，已停止新增调用。',OPENAI_HTTP_429:'OpenAI暂时限制请求速率；当前段记录待核，自动接续会稍后处理下一段。',OPENAI_INSUFFICIENT_QUOTA:'OpenAI账户额度不足，已停止新增付费请求；请核对账户额度。',OUTPUT_ALIGNMENT_MISMATCH:'本段返回的编号、页码或原文哈希不匹配；已隔离，不写入对照译文，继续其他段落。',OUTPUT_INVALID_JSON:'本段结构化返回无法解析；保留待核，继续其他段落。',OUTPUT_INCOMPLETE:'本段输出被截断或未完整结束；保留待核，继续其他段落。',OUTPUT_REFUSED_OR_EMPTY:'本段返回为空或模型拒绝处理；保留待核，继续其他段落。',OPENAI_PAUSED:'网站已停用新增付费调用；原批任务与已保存译文保留。',IMMEDIATE_OUTCOME_UNKNOWN:'本段请求结果不明，可能已计费；隔离保留、不自动重发、费用预留保留。已启用自动接续时继续其他未发送段落。',SUBMISSION_UNKNOWN_NO_MATCH:'远端暂未找到匹配任务，不能据此认定失败；保留原任务继续核查。',PDF_UNRECOGNIZED_SYMBOLS:'原文含无法识别符号，不发送模型、不计翻译完成。',SOURCE_UNRESOLVED:'模型报告本段原文不完整或无法可靠识别，已保留待核记录。其他未处理段落可以继续；本段不会自动重试，也不计翻译完成。',OUTPUT_INVALID_TRANSLATION:'本段返回内容未通过译文完整性检查；保留待核，其余段落可继续，不自动重试。',OUTPUT_SUSPECT_OMISSION:'本段译文异常短，保留待核；其余段落可继续，不自动重试。',QUALITY_NUMERIC_OR_FORMULA:'本段数字、公式或代码保留检查未通过，保留待核，不计翻译完成。'} as Record<string,string>)[code]||'此步骤未确认完成。成功结果已保留，请按错误码检查原任务；不会自动更换模型。';
const safeRun=(r:any)=>{const {lock_token,lock_until,request_hash,...d}=r;return {...d,error_message:r.error_code?errorMessage(r.error_code):null,config:parse(r.config),quote:r.quote?parse(r.quote):null,remote_usage:r.remote_usage?parse(r.remote_usage):null,busy:lock_until>Date.now(),preparation:{processed_pages:r.cursor,total_pages:parse(r.config).queue?.length??0,skipped_pages:parse(r.config).warnings?.filter((w:any)=>w.code==='PAGE_EXTRACTION_FAILED').length??0},execution:{driver:parse(r.config).automatic_job_id?'UPLOAD_EVENT':'BROWSER',auto_continue:parse(r.config).auto_continue===true,manually_paused:parse(r.config).manually_paused===true,policy:parse(r.config).continuation_policy??'legacy',parallelism_cap:r.mode==='IMMEDIATE'&&!parse(r.config).automatic_job_id&&parse(r.config).auto_continue===true?3:1,next_attempt_at:parse(r.config).next_attempt_at??null,requires_open_window:parse(r.config).automatic_job_id?!r.batch_id&&!TERMINAL.includes(r.state):r.mode==='IMMEDIATE'},context_upgrade_available:parse(r.config).prompt_version!==OA_PROMPT,notice:OA_NOTICE}};
async function units(e:Runtime,r:any){return (await e.DB.prepare('SELECT * FROM openai_translation_units WHERE run_id=? ORDER BY reader_id,ordinal').bind(r.id).all<any>()).results}
async function unitStates(e:Runtime,r:any){
 return (await e.DB.prepare('SELECT id,reader_id,ordinal,block_id,state,reused_from,attempted,cost_micro,upper_micro FROM openai_translation_units WHERE run_id=? ORDER BY reader_id,ordinal').bind(r.id).all<any>()).results;
}
async function readerRows(e:Runtime,r:any){return (await e.DB.prepare('SELECT j.id,j.paper_id,j.state,j.total_chunks,j.empty_pages,MIN(u.page) AS first_page FROM paper_translation_jobs j JOIN openai_translation_units u ON u.reader_id=j.id WHERE u.run_id=? GROUP BY j.id').bind(r.id).all<any>()).results.map(x=>({...x,reader_url:'/reader?'+new URLSearchParams({paper:x.paper_id,job:x.id,page:String(x.first_page)})}))}
function issueDetails(row:any){
 // Model diagnostics are untrusted explanations, not verified source facts or instructions.
 let modelWarnings:string[]=[];
 try{const raw=parse(row.raw_result||'null'),parts=raw?.output?.filter((x:any)=>x.type==='message').flatMap((x:any)=>x.content)||[],d=parts.length===1&&parts[0].type==='output_text'?parse(parts[0].text):null;
  if(d?.block_id===row.block_id&&d?.page===row.page&&d?.source_hash===row.source_hash&&Array.isArray(d.warnings))modelWarnings=d.warnings.filter((x:any)=>typeof x==='string').slice(0,4).map((x:string)=>x.slice(0,500));
 }catch{/* Old or malformed results still expose their recorded error code. */}
 return {id:row.id,reader_id:row.reader_id,page:row.page,block_id:row.block_id,state:row.state,error_code:row.error_code,error_message:row.error_code?errorMessage(row.error_code):null,model_warnings:modelWarnings,validation:storedResultInspection(row)};
}
async function read(e:Runtime,a:Actor,p:any){
 const r=await run(e,a,p.run_id),counts=await e.DB.prepare("SELECT COUNT(*) AS total,SUM(state='DONE') AS completed,SUM(state='PENDING') AS pending,SUM(state='IN_FLIGHT') AS in_flight,SUM(state='RESULT') AS saved_unpublished,MAX(updated_at) AS last_segment_update,SUM(state='FAILED') AS failed,SUM(state='MISSING') AS missing,SUM(state='UNKNOWN') AS unknown,SUM(state='BLOCKED') AS blocked,SUM(attempted=1) AS attempted_or_submitted_requests,SUM(attempted=1 AND cost_micro IS NULL) AS unknown_billing,COALESCE(SUM(cost_micro),0) AS known_micro FROM openai_translation_units WHERE run_id=?").bind(r.id).first<any>();
 const rows=(await e.DB.prepare("SELECT id,reader_id,ordinal,page,block_id,state,error_code,zh,usage,cost_micro,quality,reused_from,response_id,json_extract(raw_result,'$.model') AS actual_model FROM openai_translation_units WHERE run_id=? ORDER BY reader_id,ordinal LIMIT ? OFFSET ?").bind(r.id,p.limit??20,p.offset??0).all<any>()).results;
 const problems=(await e.DB.prepare("SELECT id,reader_id,page,block_id,source_hash,state,error_code,raw_result,payload FROM openai_translation_units WHERE run_id=? AND state IN ('FAILED','MISSING','UNKNOWN','BLOCKED') ORDER BY reader_id,ordinal LIMIT 10").bind(r.id).all<any>()).results,readers=await readerRows(e,r);
 const issues=problems.map(row=>{const reader=readers.find(x=>x.id===row.reader_id);return {...issueDetails(row),reader_url:reader?'/reader?'+new URLSearchParams({paper:reader.paper_id,job:row.reader_id,page:String(row.page)}):null}}),issuesTotal=counts.failed+counts.missing+counts.unknown+counts.blocked;
 return {ok:true,run:safeRun(r),counts:{...counts,unrecognized_pages:parse(r.config).warnings.filter((w:any)=>['NO_TEXT','BLOCKED_SOURCE','PAGE_EXTRACTION_FAILED'].includes(w.code)).length},readers,issues,issues_total:issuesTotal,issues_truncated:issuesTotal>issues.length,segments:rows.map(x=>({...x,usage:x.usage?parse(x.usage):null,quality:x.quality?parse(x.quality):null})),next_offset:(p.offset??0)+rows.length<counts.total?(p.offset??0)+rows.length:null}
}
async function create(e:Runtime,a:Actor,p:any,automatic?:{job_id:string;policy_revision:number}){
 const id='oatr_'+(await hash((automatic?'automatic:'+automatic.job_id:a.id)+':'+p.request_id)).slice(0,28),requestHash=await hash(JSON.stringify(p)),old=await e.DB.prepare('SELECT * FROM openai_translation_runs WHERE id=?').bind(id).first<any>();
 if(old){if(old.request_hash!==requestHash)fail(409,'IDEMPOTENCY_CONFLICT','request_id 已用于不同任务');return read(e,a,{run_id:id})}
 if(new Set(p.selections.map((s:any)=>s.paper_id)).size!==p.selections.length)fail(400,'DUPLICATE_PAPER','同一任务每篇论文只选择一个连续范围，可按段落编号缩小');
 let pages=0;for(const s of p.selections){const paper=await getPaper(e,a,s.paper_id),f=await getAttachment(e,a,s.file_id);if(f.topic_id!==paper.thread_id||f.sha256!==s.sha256||f.mime_type!=='application/pdf'||f.state!=='READY')fail(409,'PAPER_FILE_MISMATCH','来源必须是同论文 READY 原PDF及正确哈希');if(f.size_bytes>L.pdf_bytes)fail(413,'TRANSLATION_EXTRACTION_LIMIT','翻译与上传的 PDF 上限均为 100 MB（100,000,000 字节）',{allowed_bytes:L.pdf_bytes,actual_bytes:f.size_bytes});pages+=s.to-s.from+1}
 if(pages>L.pages)fail(413,'TRANSLATION_PAGE_LIMIT','每任务所选页码合计最多200页，请缩小范围');
 if(p.model!=='gpt-6-luna'&&(p.mode!=='IMMEDIATE'||p.selections.some((s:any)=>!s.block_ids?.length)||p.selections.reduce((n:number,s:any)=>n+s.block_ids.length,0)>10))fail(400,'REVIEW_SCOPE_REQUIRED','Terra / Sol 仅供手动复核最多10个明确段落；不用于自动整篇升级');
 const config={...p,...(automatic?{automatic_job_id:automatic.job_id,automatic_policy_revision:automatic.policy_revision}:{}),prompt_version:OA_PROMPT,reasoning_effort:'none',prices:OA_PRICES,queue:p.selections.flatMap((s:any)=>Array.from({length:s.to-s.from+1},(_,i)=>({paper_id:s.paper_id,file_id:s.file_id,sha256:s.sha256,page:s.from+i}))),warnings:[]};
 const time=now();await e.DB.prepare('INSERT OR IGNORE INTO openai_translation_runs(id,created_by,request_hash,mode,model,config,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').bind(id,a.id,requestHash,p.mode,p.model,JSON.stringify(config),time,time).run();const saved=await e.DB.prepare('SELECT request_hash FROM openai_translation_runs WHERE id=?').bind(id).first<any>();if(saved.request_hash!==requestHash)fail(409,'IDEMPOTENCY_CONFLICT','并发请求内容不同，请读取原任务；未覆盖');return read(e,a,{run_id:id});
}
async function prepare(e:Runtime,a:Actor,r:any){
 if(r.state!=='PREPARING')return read(e,a,{run_id:r.id});const config=parse(r.config),item=config.queue[r.cursor];if(!item)return quote(e,a,r);
 const s=config.selections.find((x:any)=>x.paper_id===item.paper_id);let pdf:any,source:any,pages:number;
 try{pdf=await openTranslationPdf(e,a,s.file_id);pages=pdf.numPages;if(item.page>pages||pages>200)fail(400,'PDF_PAGE_RANGE','页码超过原PDF或200页阅读器范围');if(config.prompt_version&&config.prompt_version!==OA_LEGACY_PROMPT)source=await sourceWithPageContext(pdf,item.page,true);else{const pg=await pdf.getPage(item.page),base=pg.getViewport({scale:1}),scale=Math.min(2,1600/base.width,Math.sqrt(3000000/(base.width*base.height)));source=agentSourcePage(await pg.getTextContent(),pg.getViewport({scale}),item.page,scale)}}catch(err){
  // Access/version/storage and database errors are not evidence of a bad page.
  // Keep the cursor for a later read; only local PDF extraction failures skip it.
  if(!(err instanceof ForumError?['PDF_PAGE_RANGE','PDF_EXTRACTION_FAILED','PDF_SOURCE_FAILED'].includes(err.code):isPdfExtractionFailure(err)))throw err;
  config.warnings.push({paper_id:s.paper_id,page:item.page,code:'PAGE_EXTRACTION_FAILED',reason:'本页文字提取失败，已自动跳过并继续后续页；本页未翻译、未调用模型。'});
  await e.DB.prepare("UPDATE openai_translation_runs SET cursor=cursor+1,config=?,updated_at=? WHERE id=? AND cursor=? AND state='PREPARING'").bind(JSON.stringify(config),now(),r.id,r.cursor).run();
  const latest=await run(e,a,r.id);return latest.cursor===config.queue.length?quote(e,a,latest):read(e,a,{run_id:r.id});
 }finally{if(pdf)await pdf.destroy()}
 const all=source.blocks;let selected=all.filter((b:any)=>!s.block_ids||s.block_ids.includes(b.id));
 if(s.selection_text){if(s.from!==s.to)fail(400,'SELECTION_SINGLE_PAGE','划词限定在同一页');const normalize=(v:string)=>v.replace(/\s+/g,' ').trim(),matched=all.filter((b:any)=>normalize(b.source).includes(normalize(s.selection_text)));if(matched.length!==1)fail(422,'SELECTION_SOURCE_MISMATCH','选中文字未唯一匹配原文段落，请使用该页段落编号翻译');selected=[{...matched[0],source:normalize(s.selection_text)}]}
 if(config.retry_run_id){const retry=await run(e,a,config.retry_run_id);if(!TERMINAL.includes(retry.state))fail(409,'RETRY_NOT_CONFIRMED','原任务尚未结束，不能补译');const failed=await unitStates(e,retry);selected=selected.filter((b:any)=>failed.some((u:any)=>['FAILED','MISSING'].includes(u.state)&&u.reader_id===readerId(retry.id,s.paper_id)&&u.block_id===b.id))}
 const rid=readerId(r.id,s.paper_id),old=await e.DB.prepare('SELECT * FROM paper_translation_jobs WHERE id=?').bind(rid).first<any>(),start=old?.total_chunks??0;
 const totals=await e.DB.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(length(json_extract(json_extract(payload,'$.input[1].content'),'$.source'))),0) AS chars FROM openai_translation_units WHERE run_id=?").bind(r.id).first<any>();
 const maxSegments=config.automatic_job_id?OA_AUTO_SEGMENTS:r.mode==='BATCH'?L.batch_segments:L.segments;
 const maxCharacters=r.mode==='IMMEDIATE'?L.immediate_characters:L.characters;
 if(totals.n+selected.length>maxSegments||totals.chars+selected.reduce((n:number,b:any)=>n+b.source.length,0)>maxCharacters){
  // A permanent capacity error must leave PREPARING, not offer an endless
  // continue button. Preserve all original selections and extracted records.
  await e.DB.prepare("UPDATE openai_translation_runs SET state='FAILED',error_code='TRANSLATION_SEGMENT_LIMIT',updated_at=? WHERE id=? AND cursor=? AND state='PREPARING'").bind(now(),r.id,r.cursor).run();
  return read(e,a,{run_id:r.id});
 }
 const mapping=new Map(selected.map((b:any,i:number)=>[b.id,start+i])),layout={...source.layout,regions:source.layout.regions.map((v:any)=>({...v,ordinals:v.ordinals.map((n:number)=>mapping.get(all[n].id)).filter((n:any)=>n!==undefined)}))};
 const layouts=old?parse(old.layout_json):{_openai:{run_id:r.id,mode:r.mode,model:r.model,prompt_version:config.prompt_version,context_upgrade_from:config.context_upgrade_from??null,source_sha256:s.sha256,coverage:{from:s.from,to:s.to,block_ids:s.block_ids??null,selection_only:!!s.selection_text},created_at:r.created_at}};layouts[item.page]=layout;
 const warnings=source.blocks.length?[]:[{page:item.page,code:'NO_TEXT',reason:'无可提取英文正文；扫描页/纯图表未做OCR，不计翻译完成'}];
 for(const b of selected.filter((b:any)=>unreadableSource(b.source)))warnings.push({page:item.page,code:'BLOCKED_SOURCE',reason:b.id+' 含不可识别字符/控制符；保留原PDF，不发送模型，不计翻译完成'});
 if(all.some((b:any)=>/\w-\s*\n\w|[=∑∫≤≥]|\bTable\s+\d/i.test(b.source)))warnings.push({page:item.page,code:'LAYOUT_REVIEW',reason:'含断词、表格或公式，版面与符号需对照PDF抽查'});
 const guard='EXISTS (SELECT 1 FROM openai_translation_runs WHERE id=? AND cursor=? AND state=\'PREPARING\')',time=now(),stmt=[];
 if(!old)stmt.push(e.DB.prepare("INSERT OR IGNORE INTO paper_translation_jobs(id,paper_id,file_id,source_sha256,manifest_sha256,layout_json,model,prompt_version,state,pages,total_chunks,total_characters,empty_pages,created_by,auth_method,created_at,updated_at) SELECT ?,?,?,?,?,'{}',?,'en-zh-layout-2','OPENAI',?,0,0,'[]',?,?,?,? WHERE "+guard).bind(rid,s.paper_id,s.file_id,s.sha256,r.request_hash,r.model,pages!,a.id,a.method,time,time,r.id,r.cursor));
 const carried=config.context_upgrade_from?(await e.DB.prepare("SELECT id,block_id,source_hash,payload,cache_hash,zh,quality FROM openai_translation_units WHERE run_id=? AND reader_id=? AND page=? AND state='DONE'").bind(config.context_upgrade_from,readerId(config.context_upgrade_from,s.paper_id),item.page).all<any>()).results:[];
 if(source.context?.unavailable_pages?.length)warnings.push({page:item.page,code:'NEIGHBOR_CONTEXT_UNAVAILABLE',reason:'相邻第 '+source.context.unavailable_pages.join('、')+' 页无法提取上下文；当前页正常处理，未臆造缺失内容。'});
 if(source.context?.continuations.length)warnings.push({page:item.page,code:'CROSS_PAGE_CONTEXT',reason:'已连读跨页原文：'+source.context.continuations.map((x:any)=>x.fragments.map((b:any)=>b.id).join(' → ')).join('；')+'。原页码和编号保持不变，连接仍需核对原PDF。'});
 for(const [i,b] of selected.entries()){
  const sh=await hash(b.source),prior=carried.find((u:any)=>u.block_id===b.id&&u.source_hash===sh),context=source.context?contextForBlock(source,b):{previous:all[all.findIndex((x:any)=>x.id===b.id)-1]?.source.slice(-800)||'',next:all[all.findIndex((x:any)=>x.id===b.id)+1]?.source.slice(0,800)||''};
  const body=prior?parse(prior.payload):responsePayload(r.model,{...b,source_hash:sh},config.glossary,context,config.prompt_version||OA_LEGACY_PROMPT),cache=prior?.cache_hash??await hash(JSON.stringify({file:s.file_id,sha:s.sha256,body})),id=r.id+'-'+(await hash(s.paper_id+':'+b.id+':'+sh)).slice(0,20),est=estimate(body,r.mode);
  const blocked=unreadableSource(b.source),reuse=blocked?null:prior??await e.DB.prepare("SELECT id,zh,quality FROM openai_translation_units WHERE cache_hash=? AND state='DONE' ORDER BY updated_at DESC LIMIT 1").bind(cache).first<any>();
  stmt.push(e.DB.prepare('INSERT OR IGNORE INTO openai_translation_units(id,run_id,reader_id,ordinal,page,block_id,source_hash,cache_hash,payload,upper_micro,state,zh,quality,reused_from,cost_micro,error_code,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE '+guard).bind(id,r.id,rid,start+i,b.page,b.id,sh,cache,JSON.stringify(body),est.upper_micro,blocked?'BLOCKED':reuse?'RESULT':'PENDING',reuse?.zh??null,reuse?.quality??null,reuse?.id??null,blocked||reuse?0:null,blocked?'PDF_UNRECOGNIZED_SYMBOLS':null,time,r.id,r.cursor));
  stmt.push(e.DB.prepare("INSERT OR IGNORE INTO paper_translation_chunks(id,job_id,ordinal,page,source,source_sha256,state,updated_at) SELECT ?,?,?,?,?,?,'PENDING',? WHERE "+guard).bind(rid+':'+(start+i),rid,start+i,b.page,b.source,sh,time,r.id,r.cursor));
 }
 const empty=old?parse(old.empty_pages):[];if(!all.length)empty.push(item.page);
 stmt.push(e.DB.prepare('UPDATE paper_translation_jobs SET total_chunks=?,total_characters=total_characters+?,layout_json=?,empty_pages=?,updated_at=? WHERE id=? AND '+guard).bind(start+selected.length,selected.reduce((n:number,b:any)=>n+b.source.length,0),JSON.stringify(layouts),JSON.stringify(empty),time,rid,r.id,r.cursor));
 config.warnings.push(...warnings.map(w=>({...w,paper_id:s.paper_id})));
 stmt.push(e.DB.prepare("UPDATE openai_translation_runs SET cursor=cursor+1,config=?,updated_at=? WHERE id=? AND cursor=? AND state='PREPARING'").bind(JSON.stringify(config),time,r.id,r.cursor));await e.DB.batch(stmt);
 const latest=await run(e,a,r.id);return latest.cursor===config.queue.length?quote(e,a,latest):read(e,a,{run_id:r.id});
}
async function quote(e:Runtime,a:Actor,r:any){
 if(!['PREPARING','QUOTED'].includes(r.state))return read(e,a,{run_id:r.id});
 const config=parse(r.config);if(r.cursor!==config.queue.length)fail(409,'SOURCE_INCOMPLETE','请先完成无费用原文提取');
 const identity:any[]=[],found=new Set<string>();
 const q={paragraphs:0,requests:0,reused:0,blocked:0,input_tokens_estimated:0,output_tokens_estimated:0,estimated_usd:0,reservation_usd:0,prices:OA_PRICES,valid_minutes:60,source_warnings:config.warnings,extraction:'text-layer only; formulas/figures remain in source; no OCR'};
 let estimatedMicro=0,reservedMicro=0;
 // Bound payload memory as whole-paper tasks grow; the quote still covers every
 // extracted unit, and the same stable identities form its confirmation hash.
 for(let offset=0;;offset+=200){
  const rows=(await e.DB.prepare('SELECT id,reader_id,block_id,cache_hash,state,reused_from,upper_micro,payload FROM openai_translation_units WHERE run_id=? ORDER BY reader_id,ordinal LIMIT 200 OFFSET ?').bind(r.id,offset).all<any>()).results;
  for(const u of rows){q.paragraphs++;identity.push([u.id,u.cache_hash,u.state]);found.add(u.reader_id+':'+u.block_id);if(u.reused_from)q.reused++;if(u.state==='BLOCKED')q.blocked++;
   if(u.state==='PENDING'){const estimateRow=estimate(parse(u.payload),r.mode);q.requests++;q.input_tokens_estimated+=estimateRow.input_estimated;q.output_tokens_estimated+=estimateRow.output_estimated;estimatedMicro+=estimateRow.estimated_micro;reservedMicro+=u.upper_micro}
  }
  if(rows.length<200)break;
 }
 if(!q.paragraphs){await e.DB.prepare("UPDATE openai_translation_runs SET state='FAILED',error_code='SOURCE_EMPTY',updated_at=? WHERE id=? AND state IN ('PREPARING','QUOTED')").bind(now(),r.id).run();return read(e,a,{run_id:r.id})}
 for(const selection of config.selections)if(selection.block_ids?.some((id:string)=>!found.has(readerId(r.id,selection.paper_id)+':'+id))&&!config.retry_run_id&&!config.warnings.some((w:any)=>w.paper_id===selection.paper_id&&w.code==='PAGE_EXTRACTION_FAILED'))fail(400,'BLOCK_NOT_FOUND','选定段落编号不在所选页码中');
 q.estimated_usd=estimatedMicro/1e6;q.reservation_usd=reservedMicro/1e6;
 const sha=await hash(JSON.stringify({q,units:identity,prompt:config.prompt_version}));
 await e.DB.prepare("UPDATE openai_translation_runs SET state='QUOTED',quote=?,quote_hash=?,quote_at=?,error_code=NULL,updated_at=? WHERE id=? AND state IN ('PREPARING','QUOTED')").bind(JSON.stringify(q),sha,now(),now(),r.id).run();return read(e,a,{run_id:r.id});
}

async function confirm(e:Runtime,a:Actor,r:any,p:any){
 if(r.state!=='QUOTED'){if(r.quote_hash===p.quote_hash)return read(e,a,{run_id:r.id});fail(409,'QUOTE_REQUIRED','请先重新估费')}
 if(r.quote_hash!==p.quote_hash||Date.now()-Date.parse(r.quote_at)>3600000)fail(409,'QUOTE_EXPIRED','估价已改变或过期，请重新估费');
 await automaticConsent(e,r);
 const q=parse(r.quote),c=await openaiConfig(e),reserve=Math.round(q.reservation_usd*1e6),budget=Math.floor(p.budget_usd*1e6);
 if(q.requests&&(!c.enabled||!c.encrypted_key))fail(409,'OPENAI_NOT_CONFIGURED','请在全站设置配置并启用独立 OpenAI 密钥');if(reserve>budget)fail(402,'TASK_BUDGET_INSUFFICIENT','任务预算低于保守费用预留，未提交');
 // Atomically claim a Batch slot and record this task's reservation; no cumulative spending cap.
 const claimed=await e.DB.prepare("UPDATE openai_translation_runs SET state='QUEUED',config=json_set(config,'$.auto_continue',json('true'),'$.manually_paused',json('false'),'$.continuation_policy','skip-unresolved-v1'),budget_micro=?,encumbered_micro=?,updated_at=? WHERE id=? AND state='QUOTED' AND quote_hash=? AND (json_extract(config,'$.automatic_job_id') IS NULL OR EXISTS(SELECT 1 FROM settings WHERE key='paper_auto_translation_v87' AND json_extract(value,'$.enabled')=1)) AND (?=0 OR mode!='BATCH' OR (SELECT COUNT(*) FROM openai_translation_runs WHERE mode='BATCH' AND state NOT IN ('PREPARING','QUOTED','COMPLETED','PARTIAL','FAILED','EXPIRED','CANCELLED'))<?)").bind(budget,reserve,now(),r.id,p.quote_hash,reserve,c.max_active_batches).run();
 if(!claimed.meta.changes){const latest=await run(e,a,r.id);if(latest.state!=='QUOTED')return read(e,a,{run_id:r.id});fail(409,'BATCH_CONCURRENCY_LIMIT','同时运行批次数已满；未发起付费请求，请等待已有任务结束')}
 await audit(e.DB,a,'OPENAI_TRANSLATION_CONFIRMED',JSON.stringify({run_id:r.id,mode:r.mode,model:r.model,reserved_micro:reserve,budget_micro:budget,quote_hash:p.quote_hash,automatic_job_id:parse(r.config).automatic_job_id??null,consent:'selected source and batch input to official OpenAI'}));return read(e,a,{run_id:r.id});
}
async function publish(e:Runtime,a:Actor,r:any,u:any){
 if(u.state!=='RESULT')return;const j=await e.DB.prepare('SELECT * FROM paper_translation_jobs WHERE id=?').bind(u.reader_id).first<any>(),paper=await getPaper(e,a,j.paper_id),c=await e.DB.prepare('SELECT * FROM paper_translation_chunks WHERE job_id=? AND ordinal=?').bind(u.reader_id,u.ordinal).first<any>();
 const unitPrompt=parse(parse(u.payload).input[1].content).prompt_version||OA_LEGACY_PROMPT,docId='document_'+(await hash('translation:'+c.id)).slice(0,28),time=now(),data={coverage:`PDF第${u.page}页，段落${u.block_id}；${r.mode}，未经人工审校；仅覆盖所选文字层。`,license:`私人阅读辅助；OpenAI ${r.model}；${unitPrompt}；源SHA256 ${j.source_sha256}`,blocks:[{id:u.block_id,page:u.page,heading:'第 '+u.page+' 页 · '+u.block_id,source:c.source,zh:u.zh,explanation:parse(u.quality||'[]').join('；')}],glossary:parse(r.config).glossary.map((t:any)=>({...t,note:'任务术语表'}))};
 const doc={id:docId,paper_id:j.paper_id,kind:'TRANSLATION',title:'OpenAI 对照译文｜'+u.block_id,data:JSON.stringify(data),source_pdf_id:j.file_id,source_sha256:j.source_sha256,revision:1,attribution:'OpenAI '+r.model,created_by:r.created_by,auth_method:'openai-translation',identity_scope:'AUTOMATIC_TRANSLATION',created_at:time,updated_by:a.id,updated_at:time},rid='oatr-document:'+u.id;
 const guard="EXISTS (SELECT 1 FROM openai_translation_units WHERE id=? AND state='RESULT')";
 await e.DB.batch([
 e.DB.prepare('INSERT OR IGNORE INTO paper_documents('+Object.keys(doc).join(',')+') SELECT '+Object.keys(doc).map(()=>'?').join(',')+' WHERE '+guard).bind(...Object.values(doc),u.id),
 e.DB.prepare('INSERT OR IGNORE INTO content_revisions(id,write_token,object_type,object_id,topic_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,request_hash,created_at) SELECT ?,?,?,?,?,1,?,?,?,?,?,?,?,? WHERE '+guard).bind(rid,rid,'paper_document',docId,paper.thread_id,'null',JSON.stringify(doc),a.id,a.name,a.method,'另存 OpenAI 对照译文，不覆盖历史',u.cache_hash,time,u.id),
 e.DB.prepare("UPDATE paper_translation_chunks SET state='DONE',zh=?,glossary=?,document_id=?,input_tokens=?,output_tokens=?,updated_at=? WHERE job_id=? AND ordinal=? AND "+guard).bind(u.zh,JSON.stringify(data.glossary),docId,u.usage?parse(u.usage).input_tokens??null:0,u.usage?parse(u.usage).output_tokens??null:0,time,u.reader_id,u.ordinal,u.id),
 e.DB.prepare('INSERT OR IGNORE INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE '+guard).bind(rid,paper.thread_id,a.id,a.name,a.method,'OpenAI '+r.model,'OPENAI_TRANSLATION_SEGMENT_SAVED',JSON.stringify({run_id:r.id,custom_id:u.id,reader_id:u.reader_id,page:u.page,source_hash:u.source_hash,prompt_version:unitPrompt,reused_from:u.reused_from}),time,u.id),
 e.DB.prepare("UPDATE openai_translation_units SET state='DONE',updated_at=? WHERE id=? AND state='RESULT'").bind(time,u.id)]);
}
async function account(e:Runtime,r:any,terminal=false){
 // Unknown billing retains its original reservation. Aggregate in SQL instead
 // of transferring every paragraph's state four times per execution step.
 await e.DB.prepare("UPDATE openai_translation_runs SET encumbered_micro=(SELECT COALESCE(SUM(CASE WHEN cost_micro IS NOT NULL THEN cost_micro WHEN attempted=1 OR state='PENDING' THEN upper_micro ELSE 0 END),0) FROM openai_translation_units WHERE run_id=?),updated_at=? WHERE id=?").bind(r.id,now(),r.id).run();
 if(!terminal)await e.DB.prepare("UPDATE openai_translation_runs SET state='PAUSED',error_code='ACTUAL_USAGE_EXCEEDS_BUDGET' WHERE id=? AND encumbered_micro>budget_micro AND state NOT IN ('PREPARING','QUOTED','COMPLETED','PARTIAL','FAILED','EXPIRED','CANCELLED')").bind(r.id).run();
 const readers=(await e.DB.prepare("SELECT reader_id,COUNT(*) AS total,SUM(state='DONE') AS done,COALESCE(SUM(CASE WHEN cost_micro IS NOT NULL THEN cost_micro WHEN attempted=1 OR state='PENDING' THEN upper_micro ELSE 0 END),0) AS reserved FROM openai_translation_units WHERE run_id=? GROUP BY reader_id").bind(r.id).all<any>()).results;
 if(readers.length)await e.DB.batch(readers.map(x=>e.DB.prepare('UPDATE paper_translation_jobs SET state=?,charged_micro_usd=?,updated_at=? WHERE id=?').bind(x.done===x.total&&!sourceIncomplete(r)?'COMPLETED':terminal?'PARTIAL':'OPENAI',x.reserved,now(),x.reader_id)));
}
async function unitSummary(e:Runtime,r:any){
 return e.DB.prepare("SELECT COUNT(*) AS total,COALESCE(SUM(state='DONE'),0) AS done,COALESCE(SUM(state='RESULT'),0) AS result,COALESCE(SUM(state='BLOCKED'),0) AS blocked,COALESCE(SUM(state='UNKNOWN'),0) AS unknown,COALESCE(SUM(state IN ('PENDING','IN_FLIGHT','RESULT')),0) AS active FROM openai_translation_units WHERE run_id=?").bind(r.id).first<any>();
}
async function immediateUnit(e:Runtime,a:Actor,r:any,u:any,key:string){
 try{
  const result=await oaJSON(key,'/responses','POST',parse(u.payload));
  await storeResult(e,r,u,result);
  const saved=await e.DB.prepare('SELECT * FROM openai_translation_units WHERE id=?').bind(u.id).first<any>();
  await publish(e,a,r,saved);
  if(saved.state==='FAILED')await audit(e.DB,a,'OPENAI_TRANSLATION_SEGMENT_ISOLATED',JSON.stringify({run_id:r.id,unit_id:u.id,code:saved.error_code,retry:false}));
  return null;
 }catch(error){
  const transport=error instanceof OpenAITransportError;
  const code=transport?error.code:error instanceof ForumError?error.code:'OPENAI_OPERATION_UNCONFIRMED';
  // A failed sibling never changes another request's state. Save each result
  // independently and retain the reservation for an uncertain sent request.
  await e.DB.prepare("UPDATE openai_translation_units SET state=?,error_code=?,updated_at=? WHERE id=? AND state='IN_FLIGHT'").bind(transport&&error.definite?'FAILED':'UNKNOWN',code,now(),u.id).run();
  await audit(e.DB,a,'OPENAI_TRANSLATION_SEGMENT_ISOLATED',JSON.stringify({run_id:r.id,unit_id:u.id,code,retry:false}));
  return {code,fatal:serviceStops.has(code),operation:!transport,delay:code==='OPENAI_HTTP_429'?Math.max(30000,Math.min(300000,(error as OpenAITransportError).retryAfterMs||30000)):transport&&error.definite?0:30000};
 }
}
async function storeResult(e:Runtime,r:any,u:any,raw:any){
 if(['RESULT','DONE','FAILED'].includes(u.state)&&u.raw_result)return;
 const usage=raw?.usage??null,cost=usageCost(usage,r.model,r.mode);let result:any,code:string|null=null;
 try{result=validatedResult(raw,u)}catch(err){code=err instanceof ForumError?err.code:'OUTPUT_INVALID';}
 await e.DB.prepare("UPDATE openai_translation_units SET state=?,zh=?,quality=?,usage=?,cost_micro=?,raw_result=?,response_id=?,error_code=?,attempted=1,updated_at=? WHERE id=? AND state NOT IN ('DONE','RESULT')").bind(result?'RESULT':'FAILED',result?.zh??null,result?JSON.stringify(result.warnings):null,usage?JSON.stringify(usage):null,cost,JSON.stringify(raw),typeof raw?.id==='string'?raw.id:null,code,now(),u.id).run();
}
async function remoteSnapshot(e:Runtime,r:any,b:any){
 if(b.id!==r.batch_id||b.input_file_id!==r.input_file_id||b.endpoint!=='/v1/responses'||b.metadata?.forum_translation_run!==r.id)fail(409,'BATCH_IDENTITY_MISMATCH','远端任务与原输入不一致，未合并');
 await e.DB.prepare('UPDATE openai_translation_runs SET error_code=NULL,remote_state=?,output_file_id=?,error_file_id=?,remote_usage=?,updated_at=? WHERE id=?').bind(b.status,b.output_file_id??null,b.error_file_id??null,JSON.stringify({usage:b.usage??null,request_counts:b.request_counts??null,expires_at:b.expires_at??null}),now(),r.id).run();
}
async function reconcile(e:Runtime,r:any,key:string,kind:'files'|'batches'){
 const c=parse(r.config),after=c.reconcile_after,listing=await oaJSON(key,'/'+kind+'?limit=100'+(kind==='files'?'&purpose=batch':'')+(after?'&after='+encodeURIComponent(after):'')),found=(listing.data||[]).filter((x:any)=>kind==='files'?x.filename===r.id+'.jsonl':x.input_file_id===r.input_file_id&&x.metadata?.forum_translation_run===r.id);
 if(found.length>1)fail(409,'MULTIPLE_REMOTE_MATCHES','有多个远端候选任务，请人工核对；禁止重发');
 if(found.length){delete c.reconcile_after;await e.DB.prepare('UPDATE openai_translation_runs SET '+(kind==='files'?"input_file_id=?,phase='INPUT_READY'":"batch_id=?,phase='SUBMITTED',state='RUNNING'")+',config=?,error_code=NULL,updated_at=? WHERE id=?').bind(found[0].id,JSON.stringify(c),now(),r.id).run();return}
 c.reconcile_after=listing.has_more?listing.last_id:null;await e.DB.prepare('UPDATE openai_translation_runs SET config=?,error_code=?,updated_at=? WHERE id=?').bind(JSON.stringify(c),listing.has_more?'RECONCILING_REMOTE_PAGES':'SUBMISSION_UNKNOWN_NO_MATCH',now(),r.id).run();
}
async function batch(e:Runtime,a:Actor,r:any,key:string){
 if(['UPLOAD_IN_FLIGHT','UPLOAD_UNKNOWN'].includes(r.phase)){await reconcile(e,r,key,'files');return}
 if(['SUBMIT_IN_FLIGHT','SUBMIT_UNKNOWN'].includes(r.phase)){await reconcile(e,r,key,'batches');return}
 if(r.batch_id){
  const b=await oaJSON(key,'/batches/'+r.batch_id);await remoteSnapshot(e,r,b);if(!REMOTE_TERMINAL.includes(b.status))return;
  // Stream both result files, check identities across files, and stage at most 15 new records per sync.
  const rows=await unitStates(e,r),expected=new Map(rows.filter(u=>!u.reused_from&&u.state!=='BLOCKED').map(u=>[u.id,u])),seen=new Set();let advanced=0;
  for(const fid of [b.output_file_id,b.error_file_id].filter(Boolean))for await(const line of openaiFileLines(key,fid)){
   if(!expected.has(line.custom_id)||seen.has(line.custom_id))fail(422,'BATCH_RESULT_ID_MISMATCH','批结果出现未知或重复custom_id；已保存成功资料保留');seen.add(line.custom_id);const u=expected.get(line.custom_id)!;
   if(['DONE','RESULT','FAILED'].includes(u.state))continue;if(advanced++>=15)continue;
   if(line.response?.status_code===200&&line.response.body){
    const sourceUnit=await e.DB.prepare('SELECT * FROM openai_translation_units WHERE run_id=? AND id=?').bind(r.id,u.id).first<any>();
    await storeResult(e,r,sourceUnit,line.response.body);
   }
   else{const expired=line.error?.code==='batch_expired',cost=line.response?.body?.usage?usageCost(line.response.body.usage,r.model,r.mode):expired?0:null;await e.DB.prepare("UPDATE openai_translation_units SET state='FAILED',error_code=?,raw_result=?,cost_micro=?,attempted=1,updated_at=? WHERE id=? AND state NOT IN ('DONE','RESULT')").bind(expired?'BATCH_EXPIRED_ITEM':'BATCH_ITEM_FAILED',JSON.stringify(line),cost,now(),u.id).run()}
  }
  // Publish durably saved results independently; failures cannot erase successes.
  for(const u of (await e.DB.prepare("SELECT * FROM openai_translation_units WHERE run_id=? AND state='RESULT' ORDER BY reader_id,ordinal LIMIT 15").bind(r.id).all<any>()).results)await publish(e,a,r,u);
  const refreshed=await unitStates(e,r);if(refreshed.some(u=>u.state==='RESULT'||seen.has(u.id)&&['PENDING','UNKNOWN','IN_FLIGHT'].includes(u.state)))return;
  for(const u of refreshed.filter(u=>!seen.has(u.id)&&!['DONE','RESULT','BLOCKED'].includes(u.state))){await e.DB.prepare("UPDATE openai_translation_units SET state='MISSING',error_code='BATCH_TERMINAL_MISSING',cost_micro=?,updated_at=? WHERE id=?").bind(b.status==='failed'?0:null,now(),u.id).run()}
  const final=await unitStates(e,r),state=b.status==='expired'?'EXPIRED':b.status==='cancelled'?'CANCELLED':b.status==='failed'?'FAILED':final.every(u=>u.state==='DONE')&&!sourceIncomplete(r)?'COMPLETED':final.some(u=>u.state==='DONE')?'PARTIAL':'FAILED';await e.DB.prepare('UPDATE openai_translation_runs SET state=?,error_code=NULL,updated_at=? WHERE id=?').bind(state,now(),r.id).run();await account(e,r,true);return;
 }
 const remaining=(await e.DB.prepare("SELECT id,payload FROM openai_translation_units WHERE run_id=? AND state='PENDING' ORDER BY reader_id,ordinal").bind(r.id).all<any>()).results;if(!remaining.length){if((await unitStates(e,r)).some(u=>u.state==='RESULT'))return;await e.DB.prepare("UPDATE openai_translation_runs SET state=?,updated_at=? WHERE id=?").bind(sourceIncomplete(r)?'PARTIAL':'COMPLETED',now(),r.id).run();await account(e,r,true);return}
 await automaticConsent(e,r);
 if(!r.input_file_id){
  const jsonl=remaining.map(u=>JSON.stringify({custom_id:u.id,method:'POST',url:'/v1/responses',body:parse(u.payload)})).join('\n')+'\n';if(new TextEncoder().encode(jsonl).length>L.input_file_bytes)fail(413,'BATCH_INPUT_LIMIT','当前任务批输入超过8 MiB，未上传或提交');
  await e.DB.prepare("UPDATE openai_translation_runs SET phase='UPLOAD_IN_FLIGHT',updated_at=? WHERE id=?").bind(now(),r.id).run();const form=new FormData();form.set('purpose','batch');form.set('file',new Blob([jsonl],{type:'application/jsonl'}),r.id+'.jsonl');form.set('expires_after[anchor]','created_at');form.set('expires_after[seconds]',String(L.retention_days*86400));
  const f=await oaJSON(key,'/files','POST',form);if(!/^file[-_][A-Za-z0-9_-]+$/.test(f.id))throw new OpenAITransportError('INPUT_FILE_UNKNOWN');await e.DB.prepare("UPDATE openai_translation_runs SET input_file_id=?,phase='INPUT_READY',updated_at=? WHERE id=?").bind(f.id,now(),r.id).run();return;
 }
 await automaticConsent(e,r);
 await e.DB.batch([e.DB.prepare("UPDATE openai_translation_runs SET phase='SUBMIT_IN_FLIGHT',submitted_at=?,updated_at=? WHERE id=?").bind(now(),now(),r.id),e.DB.prepare("UPDATE openai_translation_units SET attempted=1 WHERE run_id=? AND state='PENDING'").bind(r.id)]);
 const b=await oaJSON(key,'/batches','POST',{input_file_id:r.input_file_id,endpoint:'/v1/responses',completion_window:'24h',metadata:{forum_translation_run:r.id,prompt_version:parse(r.config).prompt_version},output_expires_after:{anchor:'created_at',seconds:L.retention_days*86400}});
 if(!/^batch_[A-Za-z0-9_-]+$/.test(b.id))throw new OpenAITransportError('BATCH_ID_UNKNOWN');await e.DB.prepare("UPDATE openai_translation_runs SET batch_id=?,state='RUNNING',phase='SUBMITTED',remote_state=?,updated_at=? WHERE id=?").bind(b.id,b.status,now(),r.id).run();
}
async function advance(e:Runtime,a:Actor,r:any){
 const execution=parse(r.config);if(execution.manually_paused||execution.next_attempt_at>Date.now()||serviceStops.has(r.error_code))return read(e,a,{run_id:r.id});
 if(r.error_code==='ACTUAL_USAGE_EXCEEDS_BUDGET'&&!r.batch_id)fail(402,'ACTUAL_USAGE_EXCEEDS_BUDGET','实际用量超过预留，新调用已停止；远端已提交批任务需查询或取消');
 if(['PREPARING','QUOTED',...TERMINAL].includes(r.state))return read(e,a,{run_id:r.id});const token=crypto.randomUUID();const claim=await e.DB.prepare('UPDATE openai_translation_runs SET lock_token=?,lock_until=? WHERE id=? AND (lock_until IS NULL OR lock_until<=?)').bind(token,Date.now()+120000,r.id,Date.now()).run();if(!claim.meta.changes)return read(e,a,{run_id:r.id});
 try{
  r=await run(e,a,r.id);if(parse(r.config).manually_paused)return read(e,a,{run_id:r.id});for(const u of (await e.DB.prepare("SELECT * FROM openai_translation_units WHERE run_id=? AND state='RESULT' AND (?='IMMEDIATE' OR reused_from IS NOT NULL) ORDER BY reader_id,ordinal LIMIT 20").bind(r.id,r.mode).all<any>()).results)await publish(e,a,r,u);
  const currentUnits=await unitSummary(e,r);
  if(!r.batch_id&&currentUnits.result&&currentUnits.done+currentUnits.result+currentUnits.blocked===currentUnits.total)return read(e,a,{run_id:r.id});
  if(currentUnits.total&&currentUnits.done===currentUnits.total&&(r.mode==='IMMEDIATE'||!r.batch_id)){await e.DB.prepare("UPDATE openai_translation_runs SET state=?,error_code=NULL,updated_at=? WHERE id=?").bind(sourceIncomplete(r)?'PARTIAL':'COMPLETED',now(),r.id).run();await account(e,r,true);return read(e,a,{run_id:r.id})}
  const config=await openaiConfig(e);if(!config.encrypted_key)fail(409,'OPENAI_KEY_REQUIRED','原任务保留；请配置原账户的OpenAI密钥后查询');const key=await translationKey(e,config);
  // A disabled switch stops new paid requests, but still permits status/result retrieval.
  if(!config.enabled&&!r.batch_id&&!['SUBMIT_UNKNOWN','SUBMIT_IN_FLIGHT','UPLOAD_UNKNOWN','UPLOAD_IN_FLIGHT'].includes(r.phase))fail(409,'OPENAI_PAUSED','新付费请求已停用，已保存结果保留');
  if(r.mode==='BATCH')await batch(e,a,r,key);
  else{
   const uncertain=(await e.DB.prepare("SELECT id,state FROM openai_translation_units WHERE run_id=? AND state IN ('UNKNOWN','IN_FLIGHT')").bind(r.id).all<any>()).results;
   for(const u of uncertain.filter(u=>u.state==='IN_FLIGHT')){await e.DB.prepare("UPDATE openai_translation_units SET state='UNKNOWN',error_code='IMMEDIATE_OUTCOME_UNKNOWN',updated_at=? WHERE id=? AND state='IN_FLIGHT'").bind(now(),u.id).run();await audit(e.DB,a,'OPENAI_TRANSLATION_SEGMENT_ISOLATED',JSON.stringify({run_id:r.id,unit_id:u.id,code:'IMMEDIATE_OUTCOME_UNKNOWN',retry:false}))}
   if(uncertain.length&&parse(r.config).continuation_policy!==CONTINUATION_POLICY){await e.DB.prepare("UPDATE openai_translation_runs SET state='UNKNOWN',error_code='IMMEDIATE_OUTCOME_UNKNOWN' WHERE id=?").bind(r.id).run();return read(e,a,{run_id:r.id})}
   const parallelism=!execution.automatic_job_id&&execution.auto_continue===true&&currentUnits.total>=20?3:1;
   const pending=(await e.DB.prepare("SELECT * FROM openai_translation_units WHERE run_id=? AND state='PENDING' ORDER BY reader_id,ordinal LIMIT ?").bind(r.id,parallelism).all<any>()).results;
   if(pending.length){
    const started=await e.DB.prepare("UPDATE openai_translation_runs SET state='RUNNING',error_code=NULL,updated_at=? WHERE id=? AND lock_token=? AND COALESCE(json_extract(config,'$.manually_paused'),0)=0 AND cancelled_at IS NULL").bind(now(),r.id,token).run();
    if(!started.meta.changes)return read(e,a,{run_id:r.id});
    const claims=await e.DB.batch(pending.map(u=>e.DB.prepare("UPDATE openai_translation_units SET state='IN_FLIGHT',attempted=1,updated_at=? WHERE id=? AND state='PENDING' AND EXISTS(SELECT 1 FROM openai_translation_runs WHERE id=? AND lock_token=? AND state='RUNNING' AND cancelled_at IS NULL AND COALESCE(json_extract(config,'$.manually_paused'),0)=0)").bind(now(),u.id,r.id,token)));
    // The run lease remains held until every claimed request has settled.
    const outcomes=await Promise.allSettled(pending.filter((_,i)=>claims[i].meta.changes).map(u=>immediateUnit(e,a,r,u,key)));
    const rejected=outcomes.find((o):o is PromiseRejectedResult=>o.status==='rejected');if(rejected)throw rejected.reason;
    const failures=outcomes.flatMap(o=>o.status==='fulfilled'&&o.value?[o.value]:[]),fatal=failures.find(f=>f.fatal),operation=failures.find(f=>f.operation),delay=Math.max(0,...failures.map(f=>f.delay));
    if(failures.length)await e.DB.prepare("UPDATE openai_translation_runs SET state=?,error_code=?,config=json_set(config,'$.next_attempt_at',?),updated_at=? WHERE id=? AND lock_token=?").bind(fatal?'PAUSED':'RUNNING',fatal?.code??operation?.code??null,fatal?0:Date.now()+delay,now(),r.id,token).run();
   }
   const latest=await unitSummary(e,r);
   if(!latest.active){const state=latest.done===latest.total&&!sourceIncomplete(r)?'COMPLETED':latest.done||latest.unknown?'PARTIAL':'FAILED';await e.DB.prepare('UPDATE openai_translation_runs SET state=?,error_code=NULL,updated_at=? WHERE id=?').bind(state,now(),r.id).run()}

  }
 }catch(err){
  const code=err instanceof OpenAITransportError?err.code:err instanceof ForumError?err.code:'OPENAI_OPERATION_UNCONFIRMED',latest=await run(e,a,r.id);
  if(r.mode==='IMMEDIATE'&&parse(latest.config).continuation_policy===CONTINUATION_POLICY&&err instanceof OpenAITransportError){
   // Quarantine only the request actually sent. Never fail untouched paragraphs or retry an uncertain request.
   await e.DB.prepare("UPDATE openai_translation_units SET state=?,error_code=?,updated_at=? WHERE run_id=? AND state='IN_FLIGHT'").bind(err.definite?'FAILED':'UNKNOWN',code,now(),r.id).run();
   const fatal=serviceStops.has(code),delay=code==='OPENAI_HTTP_429'?Math.max(30000,Math.min(300000,err.retryAfterMs||30000)):err.definite?0:30000;
   await e.DB.prepare("UPDATE openai_translation_runs SET state=?,error_code=?,config=json_set(config,'$.next_attempt_at',?),updated_at=? WHERE id=?").bind(fatal?'PAUSED':'RUNNING',fatal?code:null,fatal?0:Date.now()+delay,now(),r.id).run();
  }else if(err instanceof OpenAITransportError&&err.definite&&!latest.batch_id){
   await e.DB.prepare("UPDATE openai_translation_units SET state='FAILED',error_code=?,cost_micro=CASE WHEN attempted=0 THEN 0 ELSE NULL END,updated_at=? WHERE run_id=? AND state IN ('PENDING','IN_FLIGHT')").bind(code,now(),r.id).run();await e.DB.prepare("UPDATE openai_translation_runs SET state='FAILED',error_code=?,updated_at=? WHERE id=?").bind(code,now(),r.id).run();
  }else{await e.DB.prepare("UPDATE openai_translation_runs SET error_code=?,phase=CASE phase WHEN 'UPLOAD_IN_FLIGHT' THEN 'UPLOAD_UNKNOWN' WHEN 'SUBMIT_IN_FLIGHT' THEN 'SUBMIT_UNKNOWN' ELSE phase END,updated_at=? WHERE id=?").bind(code,now(),r.id).run();if(r.mode==='IMMEDIATE')await e.DB.prepare("UPDATE openai_translation_units SET state='UNKNOWN',error_code=? WHERE run_id=? AND state='IN_FLIGHT'").bind(code,r.id).run()}
  await audit(e.DB,a,'OPENAI_TRANSLATION_OPERATION_FAILED',JSON.stringify({run_id:r.id,code,incident_id:token}));
 }finally{try{await account(e,r);await e.DB.prepare("UPDATE openai_translation_runs SET state='PAUSED' WHERE id=? AND json_extract(config,'$.manually_paused')=1 AND state NOT IN ('COMPLETED','PARTIAL','FAILED','CANCELLED','EXPIRED')").bind(r.id).run()}finally{await e.DB.prepare('UPDATE openai_translation_runs SET lock_token=NULL,lock_until=NULL WHERE id=? AND lock_token=?').bind(r.id,token).run()}}
 return read(e,a,{run_id:r.id});
}
async function continuation(e:Runtime,a:Actor,r:any,enabled:boolean){
 if(['PREPARING','QUOTED',...TERMINAL].includes(r.state))return read(e,a,{run_id:r.id});
 if(enabled&&r.budget_micro<=0)fail(409,'QUOTE_REQUIRED','任务尚未确认范围与预算');
 if(enabled&&r.error_code==='ACTUAL_USAGE_EXCEEDS_BUDGET')fail(402,r.error_code,errorMessage(r.error_code));
 await e.DB.prepare("UPDATE openai_translation_runs SET config=json_set(config,'$.auto_continue',json(?),'$.manually_paused',json(?),'$.continuation_policy',?),state=CASE WHEN mode='IMMEDIATE' THEN ? ELSE state END,error_code=CASE WHEN mode='IMMEDIATE' THEN NULL ELSE error_code END,updated_at=? WHERE id=? AND cancelled_at IS NULL AND state NOT IN ('COMPLETED','PARTIAL','FAILED','CANCELLED','EXPIRED')").bind(enabled?'true':'false',enabled?'false':'true',CONTINUATION_POLICY,enabled?'QUEUED':'PAUSED',now(),r.id).run();
 await audit(e.DB,a,enabled?'OPENAI_TRANSLATION_CONTINUATION_ENABLED':'OPENAI_TRANSLATION_PAUSED_BY_OWNER',JSON.stringify({run_id:r.id,policy:CONTINUATION_POLICY,scope:'existing-confirmed-unsent-segments',retry_failed:false}));
 return read(e,a,{run_id:r.id});
}
async function cancel(e:Runtime,a:Actor,r:any){
 if(TERMINAL.includes(r.state))return read(e,a,{run_id:r.id});const token=crypto.randomUUID(),claim=await e.DB.prepare('UPDATE openai_translation_runs SET lock_token=?,lock_until=? WHERE id=? AND (lock_until IS NULL OR lock_until<=?)').bind(token,Date.now()+120000,r.id,Date.now()).run();if(!claim.meta.changes)fail(409,'TRANSLATION_BUSY','当前请求进行中；稍后请求取消，已执行部分可能计费');try{r=await run(e,a,r.id);
 if(r.batch_id){const c=await openaiConfig(e),key=await translationKey(e,c);await e.DB.prepare("UPDATE openai_translation_runs SET cancelled_at=?,state='CANCELLING',updated_at=? WHERE id=?").bind(now(),now(),r.id).run();try{const b=await oaJSON(key,'/batches/'+r.batch_id+'/cancel','POST');await remoteSnapshot(e,r,b)}catch{await e.DB.prepare("UPDATE openai_translation_runs SET error_code='CANCEL_OUTCOME_UNKNOWN' WHERE id=?").bind(r.id).run()}return read(e,a,{run_id:r.id})}
 if(['UPLOAD_UNKNOWN','UPLOAD_IN_FLIGHT','SUBMIT_UNKNOWN','SUBMIT_IN_FLIGHT'].includes(r.phase))fail(409,'SUBMISSION_UNKNOWN','提交结果未明，先查询原任务再取消，不能释放未知计费预留');
 await e.DB.batch([e.DB.prepare("UPDATE openai_translation_runs SET state='CANCELLED',cancelled_at=?,updated_at=? WHERE id=?").bind(now(),now(),r.id),e.DB.prepare("UPDATE openai_translation_units SET state='MISSING',cost_micro=0,error_code='CANCELLED_BEFORE_SEND' WHERE run_id=? AND state='PENDING' AND attempted=0").bind(r.id)]);await account(e,r,true);return read(e,a,{run_id:r.id});
 }finally{await e.DB.prepare('UPDATE openai_translation_runs SET lock_token=NULL,lock_until=NULL WHERE id=? AND lock_token=?').bind(r.id,token).run()}
}
async function upgradeContext(e:Runtime,a:Actor,r:any){
 const priorConfig=parse(r.config);if(priorConfig.context_upgrade_run_id)return read(e,a,{run_id:priorConfig.context_upgrade_run_id});
 if(priorConfig.prompt_version===OA_PROMPT)fail(409,'CONTEXT_ALREADY_CURRENT','本任务已使用新版跨页上下文');
 const token=crypto.randomUUID(),claim=await e.DB.prepare('UPDATE openai_translation_runs SET lock_token=?,lock_until=? WHERE id=? AND (lock_until IS NULL OR lock_until<=?)').bind(token,Date.now()+120000,r.id,Date.now()).run();
 if(!claim.meta.changes)fail(409,'TRANSLATION_BUSY','原任务正在处理一段；先停止本窗口推进，待本段保存后再更新上下文');
 try{
  r=await run(e,a,r.id);const c=parse(r.config);if(c.context_upgrade_run_id)return read(e,a,{run_id:c.context_upgrade_run_id});
  if((r.batch_id&&!TERMINAL.includes(r.state))||['SUBMIT_UNKNOWN','SUBMIT_IN_FLIGHT','UPLOAD_UNKNOWN','UPLOAD_IN_FLIGHT'].includes(r.phase))fail(409,'CONTEXT_UPGRADE_REMOTE_ACTIVE','原批次已提交或提交结果未知；先同步原任务，不能在中途替换批输入');
  let rows=await units(e,r);if(rows.some(u=>['UNKNOWN','IN_FLIGHT'].includes(u.state)))fail(409,'CONTEXT_UPGRADE_OUTCOME_UNKNOWN','仍有结果未知的段落，先核对原请求；不会重复提交');
  if(rows.length&&rows.every(u=>['DONE','BLOCKED','RESULT'].includes(u.state))&&r.state!=='PREPARING')fail(409,'NOTHING_TO_UPGRADE','没有尚未处理或确认失败的段落；原译文保留');
  for(const u of rows.filter(u=>u.state==='RESULT'))await publish(e,a,r,u);
  // One deterministic child per source task and prompt version: a lost response
  // or repeated click returns the same draft, never another paid submission.
  const input=oaSchemas.openai_translation_create.parse({request_id:'context-upgrade:'+r.id+':'+OA_PROMPT,mode:r.mode,model:r.model,glossary:c.glossary,selections:c.selections});
  const child=await create(e,a,{...input,context_upgrade_from:r.id});c.context_upgrade_run_id=child.run.id;
  const time=now();await e.DB.batch([
   e.DB.prepare("UPDATE openai_translation_units SET state='MISSING',cost_micro=0,error_code='MOVED_TO_CONTEXT_DRAFT',updated_at=? WHERE run_id=? AND state='PENDING' AND attempted=0").bind(time,r.id),
   e.DB.prepare("UPDATE openai_translation_runs SET state=CASE WHEN state IN ('COMPLETED','PARTIAL','FAILED','EXPIRED','CANCELLED') THEN state ELSE 'CANCELLED' END,config=?,error_code=NULL,cancelled_at=COALESCE(cancelled_at,?),updated_at=? WHERE id=?").bind(JSON.stringify(c),time,time,r.id)
  ]);await account(e,r,true);
  await audit(e.DB,a,'OPENAI_TRANSLATION_CONTEXT_DRAFT_CREATED',JSON.stringify({source_run_id:r.id,run_id:child.run.id,prompt_version:OA_PROMPT,preserve_successful_results:true,api_calls:0}));return read(e,a,{run_id:child.run.id});
 }finally{await e.DB.prepare('UPDATE openai_translation_runs SET lock_token=NULL,lock_until=NULL WHERE id=? AND lock_token=?').bind(r.id,token).run()}
}
async function recheckResult(e:Runtime,a:Actor,r:any,p:any){
 const token=crypto.randomUUID(),claim=await e.DB.prepare('UPDATE openai_translation_runs SET lock_token=?,lock_until=? WHERE id=? AND (lock_until IS NULL OR lock_until<=?)').bind(token,Date.now()+120000,r.id,Date.now()).run();
 if(!claim.meta.changes)fail(409,'TRANSLATION_BUSY','当前有段落正在处理，待其保存后再重新校验');
 try{
  r=await run(e,a,r.id);if(r.batch_id&&!TERMINAL.includes(r.state))fail(409,'RECHECK_BATCH_ACTIVE','先同步原批次到结束状态，再重新校验已返回的结果');
  let u=await e.DB.prepare('SELECT * FROM openai_translation_units WHERE run_id=? AND id=?').bind(r.id,p.unit_id).first<any>();
  if(!u)fail(404,'TRANSLATION_SEGMENT_NOT_FOUND','该段落不属于当前任务');
  if(u.state==='DONE')return {...await read(e,a,{run_id:r.id}),recheck:{unit_id:u.id,status:'ALREADY_SAVED',api_calls:0}};
  const eventId='oatr-recheck:'+u.id+':'+OA_VALIDATION;
  if(u.state==='FAILED'&&u.error_code==='OUTPUT_INVALID_TRANSLATION'){
   const inspected=storedResultInspection(u);if(!inspected?.recheck_eligible)fail(409,'RECHECK_NOT_VALID','已返回内容仍未通过校验，保留失败状态；未调用模型');
   const result=validatedResult(parse(u.raw_result),u),time=now(),quality=JSON.stringify([...result.warnings,'已重新校验原有返回；未再次调用模型']);
   const guard="EXISTS (SELECT 1 FROM openai_translation_units WHERE id=? AND run_id=? AND state='FAILED' AND error_code='OUTPUT_INVALID_TRANSLATION')";
   await e.DB.batch([
    e.DB.prepare('INSERT OR IGNORE INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,NULL,?,?,?,?,?,?,? WHERE '+guard).bind(eventId,a.id,a.name,a.method,a.name,'OPENAI_TRANSLATION_RESULT_RECHECKED',JSON.stringify({run_id:r.id,unit_id:u.id,previous_error_code:u.error_code,response_id:u.response_id,source_hash:u.source_hash,validation_version:OA_VALIDATION,source_kind:inspected.source_kind,api_calls:0}),time,u.id,r.id),
    e.DB.prepare("UPDATE openai_translation_units SET state='RESULT',zh=?,quality=?,error_code=NULL,updated_at=? WHERE id=? AND run_id=? AND state='FAILED' AND error_code='OUTPUT_INVALID_TRANSLATION'").bind(result.zh,quality,time,u.id,r.id)
   ]);
   u=await e.DB.prepare('SELECT * FROM openai_translation_units WHERE id=?').bind(u.id).first<any>();
  }else if(u.state!=='RESULT'||!await e.DB.prepare('SELECT id FROM audit_logs WHERE id=?').bind(eventId).first())fail(409,'RECHECK_NOT_APPLICABLE','该状态不能重新校验；不会重发请求或更改未知结果');
  // Publish the durable existing response. Usage, raw response, attempt count,
  // source version and the original charge are deliberately left unchanged.
  await publish(e,a,r,u);
  if(r.state==='PAUSED'&&r.error_code==='OUTPUT_INVALID_TRANSLATION')await e.DB.prepare("UPDATE openai_translation_runs SET state='QUEUED',error_code=NULL,updated_at=? WHERE id=? AND state='PAUSED' AND error_code='OUTPUT_INVALID_TRANSLATION'").bind(now(),r.id).run();
  await account(e,r,TERMINAL.includes(r.state));return {...await read(e,a,{run_id:r.id}),recheck:{unit_id:u.id,status:'SAVED_EXISTING_RESULT',api_calls:0,validation_version:OA_VALIDATION}};
 }finally{await e.DB.prepare('UPDATE openai_translation_runs SET lock_token=NULL,lock_until=NULL WHERE id=? AND lock_token=?').bind(r.id,token).run()}
}

// Internal, policy-constrained executor. No arbitrary selections/model/budget are accepted.
export async function automaticTranslationStep(e:Runtime,a:Actor,jobId:string):Promise<any>{
 if(a!==uploadTranslationService)fail(403,'AUTO_EXECUTOR_DENIED','自动任务仅由站点程序处理');
 const job=await e.DB.prepare('SELECT * FROM paper_auto_translations WHERE id=?').bind(jobId).first<any>();
 if(!job)fail(404,'AUTO_JOB_NOT_FOUND','自动队列记录不存在');
 if(!job.run_id){
  const policy=await autoTranslationPolicy(e),paper=await getPaper(e,a,job.paper_id),file=await getAttachment(e,a,job.file_id);
  if(!policy.enabled||job.enabled_since!==policy.enabled_since)fail(409,'AUTO_TRANSLATION_DISABLED','自动翻译已暂停');
  if(paper.is_test||paper.created_at<policy.enabled_since||paper.primary_pdf_id!==job.file_id||file.topic_id!==paper.thread_id||file.state!=='READY'||file.sha256!==job.source_sha256)fail(409,'AUTO_SOURCE_CHANGED','自动翻译源版本或适用范围已改变');
  const kind=await e.DB.prepare("SELECT json_extract(data,'$.record_kind') AS kind FROM paper_cards WHERE id=?").bind(paper.id).first<any>();if(kind?.kind==='INTERNAL_REPORT')fail(409,'AUTO_SOURCE_CHANGED','内部报告不属于自动论文翻译范围');
  let pdf:any,pages=0;
  try{
   pdf=await openTranslationPdf(e,a,file.id);
   pages=pdf.numPages;
   if(pages<1||pages>L.pages)fail(413,'TRANSLATION_PAGE_LIMIT','原PDF超过当前200页翻译上限；未调用模型');
   // A completed aligned translation or an already authorized full-source run takes precedence.
   const existing=await e.DB.prepare("SELECT id FROM openai_translation_runs WHERE model='gpt-6-luna' AND state NOT IN ('PREPARING','QUOTED','FAILED','CANCELLED','EXPIRED') AND EXISTS(SELECT 1 FROM json_each(config,'$.selections') WHERE json_extract(value,'$.paper_id')=? AND json_extract(value,'$.sha256')=? AND json_extract(value,'$.from')=1 AND json_extract(value,'$.to')>=? AND json_extract(value,'$.block_ids') IS NULL AND json_extract(value,'$.selection_text') IS NULL) LIMIT 1").bind(paper.id,file.sha256,pages).first<any>();
   const translated=await e.DB.prepare("SELECT id FROM paper_translation_jobs WHERE paper_id=? AND source_sha256=? AND state='COMPLETED' AND total_chunks>0 LIMIT 1").bind(paper.id,file.sha256).first<any>();
   if(existing||translated){if(existing)await e.DB.prepare('UPDATE paper_auto_translations SET run_id=? WHERE id=?').bind(existing.id,job.id).run();return {existing:true,run:existing?{id:existing.id}:null}}
   const decision=await classifyTranslationSource(pdf);
   if(decision!=='ENGLISH')return {disposition:decision};
  }finally{if(pdf)await pdf.destroy()}
  const p=oaSchemas.openai_translation_create.parse({request_id:'auto:'+job.id,mode:'BATCH',model:'gpt-6-luna',glossary:[],selections:[{paper_id:paper.id,file_id:file.id,sha256:file.sha256,from:1,to:pages}]});
  const created=await create(e,a,p,{job_id:job.id,policy_revision:job.policy_revision});
  await e.DB.prepare('UPDATE paper_auto_translations SET run_id=? WHERE id=? AND run_id IS NULL').bind(created.run.id,job.id).run();
  return created;
 }
 const r=await run(e,a,job.run_id);
 if(parse(r.config).automatic_job_id!==job.id)fail(409,'AUTO_RUN_MISMATCH','此任务不属于自动队列，不代为确认或推进');
 if(['PREPARING','QUOTED'].includes(r.state))await automaticConsent(e,r);
 if(r.state==='PREPARING')return prepare(e,a,r);
 if(r.state==='QUOTED'){
  const refreshed=await quote(e,a,r),current=await run(e,a,r.id);
  return confirm(e,a,current,{quote_hash:refreshed.run.quote_hash,budget_usd:Math.max(.000001,(Math.round(refreshed.run.quote.reservation_usd*1e6)+1)/1e6)});
 }
 return advance(e,a,r);
}

export async function openaiTranslationAction(e:Runtime,a:Actor,action:string,input:unknown,req?:Request):Promise<any>{
 if(!a.permissions.includes('read')||a.testOnly)fail(403,'SCOPE_DENIED','无翻译读取权限');const readonly=['openai_translation_source_info','openai_translation_config','openai_translation_read','openai_translation_list'].includes(action);
 if(!readonly&&(a.role!=='PI'||a.method.startsWith('agent-key:')||a.invocationMode==='automated'||!req))fail(403,'PI_REQUIRED','付费请求仅允许负责人主动网页确认；Agent上传译文不调用模型');if(req)sameOrigin(req);
 const p=(oaSchemas as any)[action].parse(input);
 if(action==='openai_translation_source_info')return translationSourceInfo(e,a,p);
 if(action==='openai_translation_config')return {ok:true,config:await safeOpenaiConfig(e)};
 if(action==='save_openai_translation_config')return saveOpenaiConfig(e,a,p,req!);
 if(action==='openai_translation_create')return create(e,a,p);
 if(action==='openai_translation_list'){if(p.paper_id)await getPaper(e,a,p.paper_id);const where=p.paper_id?" WHERE EXISTS (SELECT 1 FROM json_each(config,'$.selections') WHERE json_extract(value,'$.paper_id')=?)":'',args=p.paper_id?[p.paper_id]:[],n=await e.DB.prepare('SELECT COUNT(*) AS n FROM openai_translation_runs'+where).bind(...args).first<any>(),rows=(await e.DB.prepare('SELECT * FROM openai_translation_runs'+where+' ORDER BY created_at DESC,id LIMIT ? OFFSET ?').bind(...args,p.limit,p.offset).all<any>()).results;return {ok:true,runs:rows.map(safeRun),total:n.n,next_offset:p.offset+rows.length<n.n?p.offset+rows.length:null}}
 if(action==='openai_translation_read')return read(e,a,p);const r=await run(e,a,p.run_id);
 if(action==='openai_translation_prepare')return prepare(e,a,r);
 if(action==='openai_translation_quote')return quote(e,a,r);
 if(action==='openai_translation_confirm')return confirm(e,a,r,p);
 if(action==='openai_translation_advance')return advance(e,a,r);
 if(action==='openai_translation_resume')return continuation(e,a,r,true);
 if(action==='openai_translation_pause')return continuation(e,a,r,false);
 if(action==='openai_translation_cancel')return cancel(e,a,r);
 if(action==='openai_translation_upgrade_context')return upgradeContext(e,a,r);
 if(action==='openai_translation_recheck_result')return recheckResult(e,a,r,p);
 if(action==='openai_translation_retry'){
  if(!TERMINAL.includes(r.state))fail(409,'RETRY_NOT_CONFIRMED','原任务未结束或结果未知，禁止重发');const failed=(await unitStates(e,r)).filter(u=>['FAILED','MISSING'].includes(u.state));if(!failed.length)fail(409,'NOTHING_TO_RETRY','没有确认失败或缺失的段落');const c=parse(r.config);return create(e,a,oaSchemas.openai_translation_create.parse({request_id:p.request_id,mode:r.mode,model:r.model,glossary:c.glossary,selections:c.selections.map((s:any)=>({...s,block_ids:failed.filter(u=>u.reader_id===readerId(r.id,s.paper_id)).map(u=>u.block_id)})).filter((s:any)=>s.block_ids.length),retry_run_id:r.id}));
 }
 fail(404,'UNKNOWN_ACTION','未知翻译动作');
}
