'use client';
import {useEffect,useRef,useState,lazy,Suspense,type CSSProperties} from 'react';
import {ArrowUpRight,ArrowLeft,ArrowRight,BookOpen,Check,Download,RefreshCw,Minus,Plus} from 'lucide-react';
import {api,date} from '@/lib/forum-client';
import type {TranslationReadingMode} from '@/lib/translation-export';
import ReadingWorkspace from './reading-workspace';
import {documentFonts} from '../lib/document-fonts';
import Markdown from './markdown';
import TranslationText from './translation-text';
import ReadingSource from './reading-source';

export function readerUrl(paperId:string,jobId:string,page?:number){return '/reader?'+new URLSearchParams({paper:paperId,job:jobId,...(page?{page:String(page)}:{})}).toString()}
function untranslatedPageLabel(job:any,page:number){
 if(job?.translation_mode==='UPLOADED')return '尚未上传译文';
 if(job?.translation_mode==='OPENAI'){
  const coverage=job.openai_info?.coverage;
  if(coverage&&(page<coverage.from||page>coverage.to||(Array.isArray(coverage.block_ids)&&!coverage.block_ids.some((id:string)=>id.startsWith(`p${page}-`)))))return '未选择翻译';
 }
 return job?.empty_pages?.includes(page)?'未提取到可用文字':'暂无已保存译文';
}
type ReadingMode=TranslationReadingMode|'pdf'|'facsimile';
const PdfPage=lazy(()=>import('./translation-pdf-page'));
const PdfParallel=lazy(()=>import('./translation-pdf-parallel'));
const modes:[ReadingMode,string][]=[['facsimile','原貌对照'],['pdf','整页 PDF + 中文'],['bilingual','文字对照'],['chinese','只看中文'],['english','英文原文']];
const defaultPrefs={mode:'facsimile' as ReadingMode,size:16,theme:'white',width:'wide',sourceLayout:'flow',spacing:'standard',zhScale:.76};
const prefKey='owner.translation-reader.v4';

export function TranslationSegments({segments,paperId,fileId,mode,originalLines=false,pdfSha,onEvidence}:{segments:any[];paperId:string;fileId:string;mode:TranslationReadingMode;originalLines?:boolean;pdfSha?:string;onEvidence:(id:string,page:number)=>void}){
 return <>{segments.map(s=>s.data?<article key={s.ordinal} className="reader-segment" id={'translation-segment-'+s.ordinal}>
  <header className="reader-segment-meta"><span>PDF 第 {s.page} 页 <i/> 段落 {s.ordinal+1}</span><div><span>译文 v{s.revision}</span><button onClick={()=>onEvidence(fileId,s.page)}>核对原文 <ArrowUpRight size={13}/></button></div></header>
  {s.data.blocks.map((b:any)=><div className={'reader-pair reader-mode-'+mode} key={b.id}>
   {mode!=='chinese'&&<section className="reader-source" lang="en" aria-label="英文原文"><div className="reader-language"><span>EN</span>英文原文</div><ReadingSource source={b.source} firstPage={s.ordinal===0&&b.page===1} originalLines={originalLines}/></section>}
   {mode!=='english'&&<section className="reader-chinese" lang="zh-CN" aria-label="中文译文"><div className="reader-language"><span>中</span>中文译文</div><TranslationText block={b} pdfSha={pdfSha}/>{b.explanation&&<aside><h4>补充说明</h4><Markdown body={b.explanation}/></aside>}</section>}
  </div>)}
  {s.data.glossary?.length>0&&<details className="reader-glossary"><summary>本段术语 <span>{s.data.glossary.length} 个</span></summary><dl>{s.data.glossary.map((g:any,i:number)=><div key={i}><dt>{g.en} <span>{g.zh}</span></dt><dd>{g.note}</dd></div>)}</dl></details>}
  <div className="reader-segment-foot"><a href={'/?'+new URLSearchParams({paper:paperId,tab:'chinese',document:s.document_id,saved:'1'})} target="_blank" rel="noopener noreferrer">更正译文 / 修改历史 <ArrowUpRight size={12}/></a></div>
 </article>:<article className="reader-pending" key={s.ordinal}><b>PDF 第 {s.page} 页 · 段落 {s.ordinal+1}</b><p>{s.state==='FAILED'?'此段翻译失败，尚无已保存译文。':s.state==='IN_FLIGHT'?'此段正在处理，稍后可刷新已保存译文。':'此段尚未保存译文。'}</p><small>可在论文页继续翻译；阅读页不会自动发起翻译。</small></article>)}</>;
}

export default function TranslationReading({paper,files,jobId,standalone=false,refreshKey='',onEvidence}:{paper:any;files:any[];jobId:string;standalone?:boolean;refreshKey?:string;onEvidence:(id:string,page:number)=>void}){
 const [page,setPage]=useState(1),[offset,setOffset]=useState(0),[data,setData]=useState<any>(null),[prefs,setPrefs]=useState(defaultPrefs),[ready,setReady]=useState(false),[refresh,setRefresh]=useState(0),[loading,setLoading]=useState(true),[error,setError]=useState(''),[exporting,setExporting]=useState(false),[exportFormat,setExportFormat]=useState('pdf'),[exportNote,setExportNote]=useState('');
 const reading=useRef<HTMLDivElement>(null),reader=useRef<HTMLElement>(null),firstPage=useRef(true),exportActive=useRef(false),exportController=useRef<AbortController|null>(null);
 useEffect(()=>{documentFonts().catch(e=>setError('阅读字体加载失败：'+e.message))},[]);
 useEffect(()=>()=>{exportController.current?.abort()},[jobId]);
 useEffect(()=>{
  let pg=1,at=0;try{const current=localStorage.getItem(prefKey),p=JSON.parse(current||localStorage.getItem('owner.translation-reader.v3')||localStorage.getItem('owner.translation-reader.v2')||localStorage.getItem('owner.translation-reader.v1')||'{}');setPrefs({mode:current&&modes.some(([k])=>k===p.mode)?p.mode:'facsimile',size:[16,17,18,19,20,21,22,23,24].includes(p.size)?p.size:16,theme:current&&['paper','white','night'].includes(p.theme)?p.theme:p.theme==='night'?'night':'white',width:p.width==='comfortable'?'comfortable':'wide',sourceLayout:p.sourceLayout==='lines'?'lines':'flow',spacing:p.spacing==='relaxed'?'relaxed':'standard',zhScale:[.68,.72,.76,.8,.85,.9,1].includes(p.zhScale)?p.zhScale:.76});const mark=JSON.parse(localStorage.getItem('owner.translation-position:'+jobId)||'{}');if(Number.isInteger(mark.page)&&mark.page>0&&mark.page<=200){pg=mark.page;at=Number.isInteger(mark.offset)&&mark.offset>=0&&mark.offset<1200?mark.offset:0}}catch{}
  const q=new URLSearchParams(location.search),explicit=Number(q.get('page'));if(standalone&&q.has('page')&&Number.isInteger(explicit)&&explicit>0&&explicit<=200){pg=explicit;at=0}
  setPage(pg);setOffset(at);setReady(true);
 },[jobId,standalone]);
 useEffect(()=>{if(ready)try{localStorage.setItem(prefKey,JSON.stringify(prefs))}catch{}},[prefs,ready]);
 useEffect(()=>{
  if(!ready)return;let live=true;setLoading(true);setError('');
  api('translation_read',{job_id:jobId,page,offset,limit:100}).then(r=>{if(!live)return;if(page>r.job.pages){setPage(1);setOffset(0);return}if(offset>0&&!r.segments.length){setOffset(0);return}setData(r);try{localStorage.setItem('owner.translation-position:'+jobId,JSON.stringify({page,offset}))}catch{}}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoading(false)});
  return()=>{live=false};
 },[ready,jobId,page,offset,refresh,refreshKey]);
 useEffect(()=>{if(!ready)return;if(standalone){const q=new URLSearchParams(location.search);q.set('page',String(page));history.replaceState(null,'',location.pathname+'?'+q.toString())}if(firstPage.current){firstPage.current=false;return}reading.current?.scrollIntoView({block:'start'})},[page,offset,ready,standalone]);
 async function download(){
  if(exportActive.current)return;exportActive.current=true;const controller=new AbortController();exportController.current=controller;setExporting(true);setExportNote('正在准备导出…');
  try{
   let blob:Blob,filename:string,note:string;
   if(exportFormat==='pdf'){
    const {exportFacsimilePdf}=await import('./export-facsimile-pdf');
    if(!reader.current)throw Error('阅读页面暂不可用');
    const r=await exportFacsimilePdf({jobId,file:files.find(f=>f.id===data?.job.file_id),reader:reader.current,fontSize:prefs.size,zhScale:prefs.zhScale,signal:controller.signal,onProgress:setExportNote});
    blob=new Blob([new Uint8Array(r.bytes)],{type:'application/pdf'});filename=r.filename;note='已生成 '+r.pages+' 页原貌中英对照 PDF（'+r.saved+' / '+r.total+' 段已保存），保留原文图表、字体与公式。';
    if(r.fallbackCount)note+=' 第 '+r.fallbackPages.join('、')+' 页共 '+r.fallbackCount+' 处特殊字符按网页外观保留，请结合左侧原文核对。';
   }else{
    const r=await api('translation_export',{job_id:jobId,format:exportFormat,mode:['pdf','facsimile'].includes(prefs.mode)?'bilingual':prefs.mode},controller.signal);
    blob=new Blob([r.body],{type:r.mime_type});filename=r.filename;note='已生成全篇已保存译文的导出文件（'+r.saved_segments+' / '+r.total_segments+' 段）。';
   }
   controller.signal.throwIfAborted();const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);setExportNote(note);
  }catch(e:any){setExportNote(controller.signal.aborted?'已取消导出，译文仍保存在阅读页。':(e.message||'导出未完成，请重试'))}finally{exportActive.current=false;exportController.current=null;setExporting(false)}
 }
 function turn(n:number){setPage(n);setOffset(0)}
 const j=data?.job,visible=data?.page===page?data:null,info=data?.page_index.find((p:any)=>p.page===page);
 return <section ref={reader} className={'translation-reader '+(standalone?'reader-standalone':'reader-embedded')+' reader-width-'+prefs.width+' reader-view-'+prefs.mode} data-theme={prefs.theme} data-spacing={prefs.spacing} style={{'--reader-size':prefs.size+'px','--zh-scale':prefs.zhScale} as CSSProperties}>
  <div className="reader-inner">
   {!standalone&&<div className="reader-launch"><div><BookOpen size={24}/><div><h3>专注阅读已保存译文</h3><p>保留论文原貌，中文紧随对应内容；新窗口更适合长文阅读。</p></div></div><a className="reader-launch-link" href={readerUrl(paper.id,jobId,page)} target="_blank" rel="noopener noreferrer">新窗口阅读 <ArrowUpRight size={17}/></a></div>}
   <div className="reader-tools" aria-label="阅读工具">
    <div className="reader-mode-switch" role="group" aria-label="阅读语言">{modes.map(([k,label])=><button key={k} aria-pressed={prefs.mode===k} onClick={()=>setPrefs({...prefs,mode:k})}>{label}</button>)}</div>
    <div className="reader-display-controls"><div className="reader-size-control" aria-label="字号"><button aria-label="缩小字号" disabled={prefs.size<=16} onClick={()=>setPrefs({...prefs,size:prefs.size-1})}><Minus size={14}/></button><span>{prefs.size}</span><button aria-label="放大字号" disabled={prefs.size>=24} onClick={()=>setPrefs({...prefs,size:prefs.size+1})}><Plus size={14}/></button></div><label className="sr-only" htmlFor={'theme-'+jobId}>阅读背景</label><select id={'theme-'+jobId} value={prefs.theme} onChange={e=>setPrefs({...prefs,theme:e.target.value})}><option value="paper">暖白</option><option value="white">纯白</option><option value="night">深色</option></select>{standalone&&<><label className="sr-only" htmlFor={'width-'+jobId}>阅读宽度</label><select id={'width-'+jobId} value={prefs.width} onChange={e=>setPrefs({...prefs,width:e.target.value})}><option value="wide">宽幅</option><option value="comfortable">适中</option></select></>}</div>
    <details className="reader-export"><summary><Download size={15}/>导出译文</summary><div><p>原貌 PDF 使用与阅读页相同的排版，保留原文图表、中文、英文字体与公式。</p><label>文件格式<select value={exportFormat} disabled={exporting} onChange={e=>setExportFormat(e.target.value)}><option value="pdf">原貌中英对照 PDF</option><option value="html">纯文字网页</option><option value="markdown">Markdown 文档</option><option value="json">JSON 原文与译文档案</option></select></label><button disabled={exporting||!j?.completed} onClick={download}><Download size={14}/>{exporting?'正在生成…':exportFormat==='pdf'?'下载原貌 PDF':'下载导出文件'}</button>{exporting&&<button onClick={()=>exportController.current?.abort()}>取消导出</button>}<small>{exportFormat==='pdf'?'按当前字号、行距与阅读宽度，逐页保存全篇双语版面；原文每页对应一个完整 PDF 长页。未完成译文会标注，不重新翻译。':'文字格式不包含原论文图像；需要与阅读页相同的版面，请选择原貌 PDF。'}</small></div></details>
   </div>
   {exporting&&<progress className="reader-progress" aria-label="PDF 导出进度"/>}{exportNote&&<p className="reader-feedback" role="status">{exportNote}</p>}
   <div className="reader-typesetting" aria-label="正文排版">{(prefs.mode==='bilingual'||prefs.mode==='english')&&<label>英文排版<select value={prefs.sourceLayout} onChange={e=>setPrefs({...prefs,sourceLayout:e.target.value})}><option value="flow">连续正文 · 两端对齐</option><option value="lines">保留原始换行</option></select></label>}<label>中文相对字号<select value={prefs.zhScale} onChange={e=>setPrefs({...prefs,zhScale:Number(e.target.value)})}>{[.68,.72,.76,.8,.85,.9,1].map(n=><option key={n} value={n}>{Math.round(n*100)}%{n===.76?' · 推荐':''}</option>)}</select></label><label>正文行距<select value={prefs.spacing} onChange={e=>setPrefs({...prefs,spacing:e.target.value})}><option value="standard">标准</option><option value="relaxed">宽松</option></select></label>{(prefs.mode==='bilingual'||prefs.mode==='english')&&<span>排版仅影响显示；图表、公式可随时核对 PDF。</span>}</div>
   <div className="reader-status-line"><span><Check size={14}/>{j?'数据库已保存 '+j.completed+' / '+j.total_chunks+' 段':'正在读取已保存译文'}</span><span>再次阅读、导出不消耗翻译 Token</span><button disabled={loading} onClick={()=>setRefresh(v=>v+1)}><RefreshCw size={13}/>刷新译文</button></div>
   {j?.translation_mode==='OPENAI'&&<p className="translation-config-ready">OpenAI {j.model} · {j.openai_info.mode} · 覆盖第 {j.openai_info.coverage.from}–{j.openai_info.coverage.to} 页{j.openai_info.coverage.selection_only?'的选中文字':j.openai_info.coverage.block_ids?'中的指定段落':'中可提取的正文段落'}。已保存 {j.completed}/{j.total_chunks} 段；无文字层页面不计完成。图表、公式和扫描内容请核对原PDF，机器译文未经科学复核。阅读与导出不调用模型。</p>}
   {j?.translation_mode==='UPLOADED'&&<p className="translation-config-ready">{j.import_info.attribution} 上传译文 · 未调用翻译 API · {j.import_info.alignment==='paragraph'?'段落编号已对齐':'按页对照，尚未逐段对齐'}<br/>{j.import_info.coverage}{j.import_info.alignment!=='paragraph'&&<> · <a href="/translation-guide" target="_blank" rel="noopener noreferrer">助手逐段交付说明 ↗</a></>}</p>}
   {j&&<div className="translation-progress"><progress max={j.total_chunks||1} value={j.completed||0} aria-label={j.translation_mode==='OPENAI'?'所选段落翻译进度':'全文翻译进度'}/><b>{Math.round(100*(j.completed||0)/(j.total_chunks||1))}%</b><span>{j.completed} / {j.total_chunks} 段</span></div>}
   {error&&<p className="alert error" role="alert">{error}</p>}
   <div ref={reading} className="reader-page-start">
    <nav className="reader-page-nav" aria-label="PDF 页码"><button aria-label="上一页" disabled={page<=1||loading} onClick={()=>turn(page-1)}><ArrowLeft size={16}/><span>上一页</span></button><label>PDF 页码<select value={page} disabled={!j} onChange={e=>turn(Number(e.target.value))}>{Array.from({length:j?.pages||page},(_,i)=>{const p=data?.page_index.find((x:any)=>x.page===i+1);return <option key={i+1} value={i+1}>第 {i+1} 页{p?' · 已保存 '+p.completed+'/'+p.total+' 段':' · '+untranslatedPageLabel(j,i+1)}</option>})}</select></label><button aria-label="下一页" disabled={!j||page>=j.pages||loading} onClick={()=>turn(page+1)}><span>下一页</span><ArrowRight size={16}/></button></nav>
    <div className="reader-page-heading"><div><span className="reader-page-number">{String(page).padStart(2,'0')}</span><div><h2>原文第 {page} 页</h2><p>{info?info.completed+' / '+info.total+' 段已保存':'此页'+untranslatedPageLabel(j,page)} · 已保存译文对照</p></div></div>{j&&<button onClick={()=>onEvidence(j.file_id,page)}>打开 PDF 此页 <ArrowUpRight size={14}/></button>}</div>
    {prefs.mode==='pdf'&&j&&<Suspense fallback={<p className="reader-pending">正在加载 PDF 阅读组件…</p>}>{files.find(f=>f.id===j.file_id)?<PdfPage file={files.find(f=>f.id===j.file_id)} page={page}/>:<p className="reader-pending">来源 PDF 暂不可用，请返回论文附件核对。</p>}</Suspense>}
    <ReadingWorkspace key={jobId} paper={paper} file={files.find(f=>f.id===j?.file_id)} jobId={jobId} page={page}><div className="reader-content" aria-busy={loading}>{loading&&!visible?<p className="reader-pending" role="status">正在读取第 {page} 页…</p>:visible&&<>{prefs.mode==='facsimile'?<Suspense fallback={<p className="reader-pending">正在加载原貌对照…</p>}>{files.find(f=>f.id===j.file_id)?<PdfParallel file={files.find(f=>f.id===j.file_id)} page={page} segments={visible.segments} layout={visible.layout} completePage={(j.translation_mode!=='UPLOADED'||visible.segments.length>0)&&offset===0&&visible.next_offset===null&&visible.segments.every((s:any)=>s.state==='DONE'&&s.data)} paperId={paper.id} fontSize={prefs.size} zhScale={prefs.zhScale} onEvidence={onEvidence}/>:<p className="reader-pending">来源 PDF 暂不可用，请切换文字对照阅读。</p>}</Suspense>:<TranslationSegments pdfSha={j.source_sha256} segments={visible.segments} paperId={paper.id} fileId={j.file_id} mode={prefs.mode==='pdf'?'chinese':prefs.mode} originalLines={prefs.sourceLayout==='lines'} onEvidence={onEvidence}/> }{!visible.segments.length&&<div className="reader-pending"><h3>{'此页'+untranslatedPageLabel(j,page)}</h3><p>请查看 PDF 原文；不会自动调用翻译 API 补译。</p></div>}{(offset>0||visible.next_offset!==null)&&<div className="reader-page-nav"><button disabled={!offset||loading} onClick={()=>setOffset(Math.max(0,offset-100))}>本页前 100 段</button><span>本页第 {offset+1}～{offset+visible.segments.length} 段</span><button disabled={visible.next_offset===null||loading} onClick={()=>setOffset(visible.next_offset)}>本页后 100 段</button></div>}</>}</div></ReadingWorkspace>
    {j&&<nav className="reader-page-nav reader-bottom-nav" aria-label="继续阅读"><button disabled={page<=1||loading} onClick={()=>turn(page-1)}><ArrowLeft size={16}/>上一页</button><span>{page} / {j.pages}</span><button disabled={page>=j.pages||loading} onClick={()=>turn(page+1)}>下一页<ArrowRight size={16}/></button></nav>}
   </div>
   <footer className="reader-provenance"><p>译文与人工更正长期保存在论坛数据库；关闭窗口不会丢失。原文 PDF 版本改变时保留旧译稿。机器译文请结合原文核对。</p>{j&&<details><summary>来源与保存信息</summary><dl><dt>来源 PDF</dt><dd>{j.file_id}</dd><dt>SHA256</dt><dd><code>{j.source_sha256}</code></dd><dt>译文任务</dt><dd>{j.id}</dd><dt>最近保存</dt><dd>{date(j.updated_at)}</dd></dl></details>}</footer>
  </div>
 </section>;
}
