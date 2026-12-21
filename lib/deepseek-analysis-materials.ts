import {z} from 'zod';
import {fail,getTopic,runTool,type Actor,type Runtime} from './forum';
import {getPaper} from './papers';
import {PAPER_SECTIONS} from './paper-contracts';
export const AGENT:Actor={id:'agent:DeepSeek',name:'DeepSeek',role:'AGENT',method:'builtin:deepseek',testOnly:false,permissions:['read']};
export const ANALYSIS_MODES={evidence:'证据核查',critique:'方案质疑',compare:'论文对照',polish:'英文润色'} as const;
export const ANALYSIS_INSTRUCTIONS={
 evidence:'核查用户结论是否受所给证据支持。逐项列出结论、支持/部分支持/不支持/材料不足、来源编号与具体依据。注意对照条件和因果推断，不用精读者的评论代替原文证据。',
 critique:'作为独立审阅者检查研究方案的定义、可证伪性、对照、混杂因素和资源假设。给出优先级最高的具体问题、对应来源和最低限度的验证办法。不要为了反对而编造缺陷。',
 compare:'仅依据所给材料，按同一标准对照论文的目标、假设、方法、实验条件、结果和局限。缺失项明确标出。不能仅凭这几份材料断言研究空白或创新性。',
 polish:'润色给定英文科研文字，保留原意、数值、引用、公式和结论强度。先给可用的修改稿，再列关键改动及需作者确认的歧义。不编造文献或实验结果。'
};
const id=z.string().min(1).max(100);
const section=z.enum(['overview','motivation','method','experiments','results','limitations','reproducibility','implications','evidence_notes','brief']);
export const selectionSchema=z.object({text:z.string().trim().max(40000).default(''),include_topic:z.boolean().default(false),reply_ids:z.array(id).max(20).default([]),documents:z.array(z.object({paper_id:id,document_id:id,section}).strict()).max(12).default([]),pdf_pages:z.array(z.object({paper_id:id,page:z.number().int().min(1).max(200)}).strict()).max(6).default([])}).strict();
export const analysisStart=z.object({topic_id:id,mode:z.enum(['evidence','critique','compare','polish']),goal:z.string().trim().max(4000).default(''),materials:selectionSchema,request_id:z.string().min(8).max(100)}).strict();
export type Material={id:string;label:string;kind:string;body:string;[key:string]:unknown};
export async function allowedPapers(e:Runtime,a:Actor,topicId:string){
 const topic=await getTopic(e.DB,a,topicId);
 const rows=(await e.DB.prepare("SELECT p.id,p.metadata,p.primary_pdf_id FROM papers p JOIN topics t ON t.id=p.thread_id WHERE t.deleted_at IS NULL AND (p.thread_id=? OR EXISTS (SELECT 1 FROM paper_task_links l WHERE l.paper_id=p.id AND l.topic_id=? AND l.active=1)) ORDER BY p.updated_at DESC LIMIT 100").bind(topic.id,topic.id).all<any>()).results;
 return rows.map(p=>({id:p.id,title:JSON.parse(p.metadata).title_zh||JSON.parse(p.metadata).title||p.id,primary_pdf_id:p.primary_pdf_id}));
}
export async function analysisSources(e:Runtime,a:Actor,input:unknown){
 const p=z.object({topic_id:id,offset:z.number().int().min(0).max(100000).default(0)}).strict().parse(input),topic=await getTopic(e.DB,a,p.topic_id);
 const rows=(await e.DB.prepare('SELECT id,attribution,body,created_at FROM replies WHERE topic_id=? AND deleted_at IS NULL ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET ?').bind(topic.id,p.offset).all<any>()).results;
 const total=(await e.DB.prepare('SELECT COUNT(*) AS n FROM replies WHERE topic_id=? AND deleted_at IS NULL').bind(topic.id).first<any>()).n;
 return {ok:true,topic:{id:topic.id,title:topic.title,characters:topic.body.length},replies:rows.map(r=>({id:r.id,attribution:r.attribution,preview:r.body.slice(0,200),characters:r.body.length,created_at:r.created_at})),next_offset:p.offset+20<total?p.offset+20:null,total,papers:await allowedPapers(e,a,p.topic_id)};
}
export async function analysisPaperSources(e:Runtime,a:Actor,input:unknown){
 const p=z.object({topic_id:id,paper_id:id,offset:z.number().int().min(0).max(100000).default(0)}).strict().parse(input);
 if(!(await allowedPapers(e,a,p.topic_id)).some(x=>x.id===p.paper_id))fail(403,'AGENT_SCOPE_DENIED','请先把论文关联到本主题');
 await getPaper(e,a,p.paper_id);
 const rows=(await e.DB.prepare("SELECT id,title,data,revision,attribution,source_pdf_id FROM paper_documents WHERE paper_id=? AND kind='READING' AND deleted_at IS NULL ORDER BY updated_at DESC,id LIMIT 20 OFFSET ?").bind(p.paper_id,p.offset).all<any>()).results;
 const total=(await e.DB.prepare("SELECT COUNT(*) AS n FROM paper_documents WHERE paper_id=? AND kind='READING' AND deleted_at IS NULL").bind(p.paper_id).first<any>()).n;
 return {ok:true,documents:rows.map(d=>({id:d.id,title:d.title,revision:d.revision,attribution:d.attribution,sections:[...Object.entries(PAPER_SECTIONS).filter(([key])=>JSON.parse(d.data).sections?.[key]).map(([key,label])=>({key,label})),...(Object.keys(JSON.parse(d.data).brief||{}).length?[{key:'brief',label:'短交接卡'}]:[])]})),next_offset:p.offset+20<total?p.offset+20:null};
}
export async function collectMaterials(e:Runtime,a:Actor,topic:any,selection:z.infer<typeof selectionSchema>){
 const items:Material[]=[],papers=await allowedPapers(e,a,topic.id),allowed=new Map(papers.map(p=>[p.id,p]));
 if(selection.text)items.push({id:'provided_text',label:'本次提供的文字',kind:'provided',body:selection.text});
 if(selection.include_topic)items.push({id:topic.id,label:topic.title,kind:'topic',revision:topic.content_revision,body:topic.body});
 for(const rid of new Set(selection.reply_ids)){
  const r=await e.DB.prepare('SELECT id,body,content_revision,attribution FROM replies WHERE id=? AND topic_id=? AND deleted_at IS NULL').bind(rid,topic.id).first<any>();
  if(!r)fail(404,'AGENT_MATERIAL_MISSING','所选留言已删除或不属于本主题，请重新选择');
  items.push({id:r.id,label:r.attribution+' 的留言',kind:'reply',revision:r.content_revision,body:r.body});
 }
 const used=new Set<string>();
 for(const d of selection.documents){
  if(!allowed.has(d.paper_id))fail(403,'AGENT_SCOPE_DENIED','所选论文未关联到本主题');
  const key=d.document_id+':'+d.section;if(used.has(key))continue;used.add(key);
  const r=await runTool(e,a,'read_paper_document',d);
  if(r.document.kind!=='READING')fail(400,'AGENT_MATERIAL_KIND','请选择精读文稿的具体章节');
  const body=d.section==='brief'?JSON.stringify(r.data.brief):r.data.body;
  if(!body||body==='{}')fail(400,'AGENT_MATERIAL_EMPTY','所选精读章节为空');
  items.push({id:key,label:allowed.get(d.paper_id)!.title+' / '+r.document.title+' / '+(d.section==='brief'?'短交接卡':PAPER_SECTIONS[d.section]),kind:'reading_interpretation',paper_id:d.paper_id,revision:r.document.revision,source_pdf_id:r.document.source_pdf_id,source_sha256:r.document.source_sha256,body});
 }
 for(const p of selection.pdf_pages){
  const paper=allowed.get(p.paper_id);if(!paper)fail(403,'AGENT_SCOPE_DENIED','所选论文未关联到本主题');
  if(!paper.primary_pdf_id)fail(400,'AGENT_PDF_MISSING','该论文没有主 PDF');
  const key=paper.primary_pdf_id+':'+p.page;if(used.has(key))continue;used.add(key);
  const r=await runTool(e,a,'get_paper_translation_source',{paper_id:p.paper_id,source_pdf_id:paper.primary_pdf_id,page:p.page,offset:0,limit:40});
  if(r.next_offset!==null)fail(413,'AGENT_PAGE_TOO_LONG','该页段落较多，请改为粘贴需要核查的原文片段');
  if(!r.blocks.length)fail(422,'AGENT_PAGE_EMPTY','该页未提取到文字，请提供可读原文；不能把扫描图当作已读证据');
  items.push({id:key,label:paper.title+' / PDF 第 '+p.page+' 页',kind:'pdf_text',paper_id:p.paper_id,source_pdf_id:paper.primary_pdf_id,source_sha256:r.source_sha256,page:p.page,body:r.blocks.map((b:any)=>'['+b.id+'] '+b.source).join('\n')});
 }
 if(!items.length)fail(400,'AGENT_MATERIAL_REQUIRED','请粘贴材料或选择具体留言、精读章节、PDF 页');
 const bytes=new TextEncoder().encode(JSON.stringify(items)).length;
 if(bytes>90000)fail(413,'AGENT_MATERIAL_TOO_LARGE','本次材料过多（最多约 90 KB），请缩小到需要分析的章节或片段；尚未调用模型');
 return {items,bytes,paper_ids:[...new Set(items.flatMap(x=>x.paper_id?[String(x.paper_id)]:[]))],manifest:items.map(({body,...source})=>({...source,characters:body.length}))};
}
