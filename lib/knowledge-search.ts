import {z} from 'zod';
import {fail,now,type Actor,type Runtime} from './forum';
import {likeLiteral} from './paper-search';
import {readyFileBytes} from './file-resources';
export const SEARCH_GUIDE='全站查找先用 search_forum：一次检索主题、回复、稿件版本与审稿记录、摘要、论文精读、已有译文、课程、经验档案和已索引附件正文；返回命中片段及原始位置，不触发模型。attachment_search_status 显示附件索引覆盖，未索引/扫描件不能宣称已检索全文。';
export const searchSchemas={search_forum:z.object({q:z.string().trim().min(1).max(160),kind:z.enum(['all','topic','manuscript','reply','summary','paper','document','translation','course','attachment','failure']).default('all'),category_id:z.string().max(48).optional(),include_tests:z.boolean().default(false),limit:z.number().int().min(1).max(50).default(20),offset:z.number().int().min(0).max(100000).default(0)}).strict(),attachment_search_status:z.object({}).strict()};
const fileVisible="f.state='READY' AND f.deleted_at IS NULL AND (f.reply_id IS NULL OR EXISTS (SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.topic_id=f.topic_id AND r.deleted_at IS NULL))";
// Keep every compound within the deployed D1 limit. OFFSET prevents SQLite
// from flattening nested groups back into an oversized compound.
function boundedUnion(branches:string[]):string{
 if(branches.length<=5)return branches.join(' UNION ALL ');
 const groups:string[]=[];for(let i=0;i<branches.length;i+=5)groups.push('SELECT * FROM ('+boundedUnion(branches.slice(i,i+5))+' LIMIT -1 OFFSET 0)');
 return boundedUnion(groups);
}
export async function searchTool(e:Runtime,a:Actor,name:string,input:unknown){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','当前凭据不能搜索');const p=(searchSchemas as any)[name].parse(input??{});
 if(name==='attachment_search_status')return searchStatus(e,a);
 const scope=`t.deleted_at IS NULL${a.testOnly?' AND t.is_test=1':p.include_tests?'':' AND t.is_test=0'}${p.category_id?' AND t.category_id=?':''}`;
 const sources:[string,string][]=[
 ['topic',`SELECT 'topic' kind,t.id,t.id topic_id,NULL reply_id,t.title,t.body,'/?topic='||t.id url,t.updated_at,0 page FROM topics t WHERE ${scope}`],
 ['manuscript',`SELECT 'manuscript',m.id,t.id,NULL,t.title||' · '||m.reason,json_extract(m.after_content,'$.data'),'/?view=writing&topic='||t.id||'&ms=history&entry='||m.id,m.created_at,0 FROM content_revisions m JOIN topics t ON t.id=m.object_id WHERE ${scope} AND m.object_type='manuscript' AND t.category_id='writing'`],
 ['reply',`SELECT 'reply',r.id,t.id,r.id,t.title||' · '||r.attribution,r.body,'/?topic='||t.id||'&reply='||r.id,COALESCE(r.edited_at,r.created_at),0 FROM replies r JOIN topics t ON t.id=r.topic_id WHERE ${scope} AND r.deleted_at IS NULL`],
 ['summary',`SELECT 'summary',t.id,t.id,NULL,t.title||' · 工作摘要',s.content,'/?topic='||t.id||'&section=summary',s.updated_at,0 FROM topic_summaries s JOIN topics t ON t.id=s.topic_id WHERE ${scope}`],
 ['paper',`SELECT 'paper',p.id,t.id,NULL,COALESCE(json_extract(p.metadata,'$.title'),'论文'),p.metadata||' '||COALESCE(r.sections,'')||' '||COALESCE(r.brief,'')||' '||COALESCE(r.evidence,''),'/?paper='||p.id,p.updated_at,0 FROM papers p JOIN topics t ON t.id=p.thread_id LEFT JOIN paper_readings r ON r.id=p.id WHERE ${scope}`],
 ['document',`SELECT 'document',d.id,t.id,NULL,d.title,d.data,'/?paper='||p.id||'&document='||d.id||'&tab='||CASE d.kind WHEN 'TRANSLATION' THEN 'chinese' WHEN 'SYNTHESIS' THEN 'synthesis' ELSE 'independent' END,d.updated_at,0 FROM paper_documents d JOIN papers p ON p.id=d.paper_id JOIN topics t ON t.id=p.thread_id WHERE ${scope} AND d.deleted_at IS NULL`],
 ['translation',`SELECT 'translation',x.id,t.id,NULL,COALESCE(json_extract(p.metadata,'$.title'),'论文')||' · 第 '||x.page||' 页',x.source||' '||COALESCE(x.zh,''),'/reader?paper='||p.id||'&job='||j.id||'&page='||x.page,x.updated_at,x.page FROM paper_translation_chunks x JOIN paper_translation_jobs j ON j.id=x.job_id JOIN papers p ON p.id=j.paper_id JOIN topics t ON t.id=p.thread_id JOIN attachments f ON f.id=j.file_id WHERE ${scope} AND ${fileVisible}`],
 ['course',`SELECT 'course',c.id,t.id,NULL,c.title,c.description,'/?view=courses&course='||c.id,c.updated_at,0 FROM courses c JOIN topics t ON t.id=c.topic_id WHERE ${scope} AND c.deleted_at IS NULL UNION ALL SELECT 'course',l.id,t.id,l.reply_id,c.title||' · '||l.title,l.description,'/?view=courses&course='||c.id||'&lesson='||l.id,l.updated_at,0 FROM course_lessons l JOIN courses c ON c.id=l.course_id JOIN topics t ON t.id=c.topic_id WHERE ${scope} AND c.deleted_at IS NULL AND l.deleted_at IS NULL`],
 ['failure',`SELECT 'failure',f.id,t.id,NULL,t.title,f.data,'/?failure='||f.id,f.updated_at,0 FROM failure_cases f JOIN topics t ON t.id=f.thread_id WHERE ${scope}`],
 ['attachment',`SELECT 'attachment',f.id,t.id,f.reply_id,COALESCE(f.display_name,f.filename),f.filename||' '||COALESCE(f.description,''),'/?topic='||t.id||CASE WHEN f.reply_id IS NULL THEN '' ELSE '&reply='||f.reply_id END,COALESCE(f.edited_at,f.created_at),0 FROM attachments f JOIN topics t ON t.id=f.topic_id WHERE ${scope} AND ${fileVisible} UNION ALL SELECT 'attachment',f.id||':'||x.page,t.id,f.reply_id,COALESCE(f.display_name,f.filename)||CASE WHEN f.mime_type='application/pdf' THEN ' · 第 '||x.page||' 页' ELSE ' · 文本段 '||x.page END,x.body,'/?topic='||t.id||CASE WHEN f.reply_id IS NULL THEN '' ELSE '&reply='||f.reply_id END,f.created_at,x.page FROM attachment_text_pages x JOIN attachments f ON f.id=x.attachment_id AND f.sha256=x.sha256 JOIN topics t ON t.id=f.topic_id WHERE ${scope} AND ${fileVisible}`]
 ];
 const selected=sources.filter(([kind])=>p.kind==='all'||p.kind===kind),binds:any[]=[];for(const [kind] of selected)if(p.category_id)binds.push(...Array(kind==='course'||kind==='attachment'?2:1).fill(p.category_id));
 const q=`WITH source(kind,id,topic_id,reply_id,title,body,url,updated_at,page) AS (${boundedUnion(selected.flatMap(([,sql])=>sql.split(' UNION ALL ')))}) SELECT kind,id,topic_id,reply_id,title,url,updated_at,page,substr(body,MAX(1,instr(lower(body),lower(?))-65),300) snippet FROM source WHERE (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\') ORDER BY CASE WHEN title LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END,updated_at DESC,kind,id LIMIT ? OFFSET ?`;
 const rows=(await e.DB.prepare(q).bind(...binds,p.q,likeLiteral(p.q),likeLiteral(p.q),likeLiteral(p.q),p.limit+1,p.offset).all<any>()).results;
 return {ok:true,results:rows.slice(0,p.limit),next_offset:rows.length>p.limit?p.offset+p.limit:null,query:p.q,api_calls:0,attachment_coverage:await searchStatus(e,a),guide:SEARCH_GUIDE};
}
async function searchStatus(e:Runtime,a:Actor){
 const rows=(await e.DB.prepare(`SELECT CASE WHEN i.sha256 IS NULL OR i.sha256!=f.sha256 THEN 'PENDING' ELSE i.state END state,COUNT(*) count FROM attachments f JOIN topics t ON t.id=f.topic_id LEFT JOIN attachment_text_index i ON i.attachment_id=f.id WHERE t.deleted_at IS NULL AND t.is_test=? AND ${fileVisible} GROUP BY 1`).bind(a.testOnly?1:0).all<any>()).results;
 const counts=Object.fromEntries(rows.map(r=>[r.state,r.count]));const issues=(await e.DB.prepare(`SELECT f.id,f.topic_id,f.reply_id,f.filename,i.state,i.error,i.truncated FROM attachments f JOIN topics t ON t.id=f.topic_id JOIN attachment_text_index i ON i.attachment_id=f.id AND i.sha256=f.sha256 WHERE t.deleted_at IS NULL AND t.is_test=? AND ${fileVisible} AND (i.state IN ('ERROR','SKIPPED','NO_TEXT') OR i.truncated=1) ORDER BY i.updated_at DESC LIMIT 20`).bind(a.testOnly?1:0).all<any>()).results;return {ok:true,counts,issues,notice:'附件名始终可检索；正文仅覆盖已索引文字。PDF 无文字页不会执行 OCR；PPTX、图片、ZIP 等仅检索名称。索引上限：PDF 10 MiB / 300 页，每次 4 页；UTF-8 文本 1 MiB。单页超过 60000 字会标注截断。'};
}
export async function indexAttachmentText(e:Runtime,a:Actor,input:unknown){
 if(a.role!=='PI')fail(403,'PI_REQUIRED','索引维护仅限负责人网页');const p=z.object({attachment_id:z.string().max(100).optional(),retry_errors:z.boolean().default(false)}).strict().parse(input??{});
 const f=await e.DB.prepare(`SELECT f.*,i.sha256 indexed_sha,i.next_page,i.state indexed_state FROM attachments f JOIN topics t ON t.id=f.topic_id LEFT JOIN attachment_text_index i ON i.attachment_id=f.id WHERE t.deleted_at IS NULL AND t.is_test=0 AND ${fileVisible} AND ${p.attachment_id?'f.id=?':(p.retry_errors?"i.state='ERROR'":"(i.attachment_id IS NULL OR i.sha256!=f.sha256 OR i.state='PARTIAL')")} ORDER BY f.created_at,f.id LIMIT 1`).bind(...(p.attachment_id?[p.attachment_id]:[])).first<any>();
 if(!f)return {ok:true,done:true,coverage:await searchStatus(e,a)};
 if(p.attachment_id&&f.indexed_sha===f.sha256&&['READY','NO_TEXT','SKIPPED'].includes(f.indexed_state))return {ok:true,done:false,filename:f.filename,state:f.indexed_state,coverage:await searchStatus(e,a)};
 let state='READY',error:string|null=null,total=1,next=1,truncated=0,pdf:any;const pages:{page:number,body:string}[]=[];
 try{
  const ext=f.filename.split('.').pop()?.toLowerCase();if(ext!=='pdf'&&!['txt','md','csv','json','jsonl','py','js','ts','ipynb'].includes(ext||'')){state='SKIPPED';error='此格式仅索引文件名和说明'}
  else if(f.size_bytes>(ext==='pdf'?10*1024*1024:1024*1024)){state='SKIPPED';error='文件超过正文索引大小上限'}
  else{
   const bytes=await readyFileBytes(e,a,f.id,10*1024*1024);
   if(ext==='pdf'){
    const {getDocumentProxy}=await import('unpdf');pdf=await getDocumentProxy(bytes.bytes,{isEvalSupported:false,enableXfa:false,useSystemFonts:false,disableFontFace:true,useWorkerFetch:false,useWasm:false,verbosity:0});total=pdf.numPages;if(total>300){state='SKIPPED';error='PDF 超过 300 页，仅索引名称'}
    else{next=f.indexed_sha===f.sha256&&f.indexed_state==='PARTIAL'?f.next_page:1;for(let n=next;n<=Math.min(total,next+3);n++){const pg=await pdf.getPage(n),data=await pg.getTextContent(),body=data.items.map((x:any)=>x.str===undefined?'':x.str+(x.hasEOL?'\n':' ')).join('');truncated|=Number(body.length>60000);pages.push({page:n,body:body.slice(0,60000)});pg.cleanup()}next+=pages.length;state=next<=total?'PARTIAL':'READY'}
   }else{const body=new TextDecoder('utf-8',{fatal:true}).decode(bytes.bytes);for(let i=0;i<body.length;i+=60000)pages.push({page:pages.length+1,body:body.slice(i,i+60000)});total=Math.max(1,pages.length);next=total+1}
  }
 }catch{state='ERROR';error='提取失败，可重试；原附件不受影响'}finally{if(pdf)await pdf.destroy()}
 const writes:any[]=[];if(f.indexed_sha!==f.sha256||f.indexed_state!=='PARTIAL')writes.push(e.DB.prepare('DELETE FROM attachment_text_pages WHERE attachment_id=?').bind(f.id));
 for(const page of pages)writes.push(e.DB.prepare('INSERT INTO attachment_text_pages(id,attachment_id,sha256,page,body) VALUES (?,?,?,?,?) ON CONFLICT(attachment_id,page) DO UPDATE SET sha256=excluded.sha256,body=excluded.body').bind(f.id+':'+page.page,f.id,f.sha256,page.page,page.body));
 writes.push(e.DB.prepare("INSERT INTO attachment_text_index(attachment_id,sha256,state,next_page,total_pages,truncated,error,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(attachment_id) DO UPDATE SET sha256=excluded.sha256,state=CASE WHEN attachment_text_index.sha256=excluded.sha256 AND attachment_text_index.state IN ('PARTIAL','READY','NO_TEXT') AND excluded.state IN ('PARTIAL','READY','NO_TEXT') AND attachment_text_index.next_page>excluded.next_page THEN attachment_text_index.state ELSE excluded.state END,next_page=MAX(CASE WHEN attachment_text_index.sha256=excluded.sha256 AND attachment_text_index.state IN ('PARTIAL','READY','NO_TEXT') AND excluded.state IN ('PARTIAL','READY','NO_TEXT') THEN attachment_text_index.next_page ELSE 1 END,excluded.next_page),total_pages=excluded.total_pages,truncated=MAX(attachment_text_index.truncated,excluded.truncated),error=excluded.error,updated_at=excluded.updated_at").bind(f.id,f.sha256,state,next,total,truncated,error,now()));await e.DB.batch(writes);
 if(state==='READY'){const n=await e.DB.prepare("SELECT COUNT(*) n FROM attachment_text_pages WHERE attachment_id=? AND trim(body)!=''").bind(f.id).first<any>();if(!n?.n){state='NO_TEXT';await e.DB.prepare("UPDATE attachment_text_index SET state='NO_TEXT' WHERE attachment_id=?").bind(f.id).run()}}
 return {ok:true,done:false,attachment_id:f.id,filename:f.filename,state,error,next_page:next,total_pages:total,truncated:!!truncated,coverage:await searchStatus(e,a),api_calls:0};
}
