'use client';
import {useEffect,useMemo,useState} from 'react';
import {documentFonts} from '../lib/document-fonts';
import {renderFacsimilePage,type FacsimilePage} from '../lib/facsimile-page';
import FacsimileSheet,{OriginalSlice} from './facsimile-sheet';
import {useVerifiedPdf} from './use-verified-pdf';

export default function TranslationPdfParallel({file,page,segments,layout,completePage,paperId,fontSize=16,zhScale=.76,onEvidence}:{file:any;page:number;segments:any[];layout?:any;completePage:boolean;paperId:string;fontSize?:number;zhScale?:number;onEvidence:(id:string,page:number)=>void}){
 const {pdf,error:loadError}=useVerifiedPdf(file),[result,setResult]=useState<(FacsimilePage&{key:string})|null>(null),[error,setError]=useState(''),[zoom,setZoom]=useState(1);
 const blocks=useMemo(()=>segments.flatMap(s=>s.data?.blocks?.map((b:any)=>({...b,ordinal:s.ordinal,revision:s.revision,document_id:s.document_id}))||[]),[segments]);
 const sources=useMemo(()=>blocks.map(b=>b.source),[blocks]);
 const key=file.id+':'+file.sha256+':'+page+':'+segments.map(s=>s.ordinal+'-'+s.revision+'-'+s.state).join(',')+':'+completePage+':'+(layout?'layout-v2':'legacy');
 useEffect(()=>{if(!pdf)return;let live=true;const controller=new AbortController();setError('');
  documentFonts().then(()=>renderFacsimilePage(pdf,page,segments,layout,completePage,{signal:controller.signal})).then(result=>{if(live)setResult({...result,key})}).catch(e=>{if(live&&e.name!=='RenderingCancelledException'&&e.name!=='AbortError')setError(e.message||'PDF 页面无法渲染')});
  return()=>{live=false;controller.abort()};
 },[pdf,page,key,sources,completePage,layout]);
 const visible=result?.key===key?result:null;
 return <section className="facsimile-reader" aria-label="论文原貌对照">
 <div className="facsimile-toolbar"><span>原文与译文 · 连续对照</span><label>页面缩放<select value={zoom} onChange={e=>setZoom(Number(e.target.value))}><option value={1}>适合窗口</option><option value={1.25}>125%</option><option value={1.5}>150%</option></select></label></div>
 {(loadError||error)&&<p className="alert error" role="alert">{loadError||error}。可切换“文字对照”阅读已保存译文。</p>}
 {!visible&&!loadError&&!error&&<p className="reader-pending" role="status">正在打开原貌对照…</p>}
 {visible&&<><div className="facsimile-scroll"><FacsimileSheet page={visible} pdfSha={file.sha256} fontSize={fontSize} zoom={zoom} zhScale={zhScale}/></div>
 <details className="facsimile-details"><summary>查看原文、译文版本与来源</summary><p>PDF 大小与 SHA256 已核验。保留原文的图表、字体和公式，译文按已保存的对应关系排列；阅读排版不修改已保存内容。</p><p>{visible.plan.reason}</p>{visible.reading.notes.length>0&&<details className="facsimile-margin"><summary>原页边注</summary>{visible.reading.notes.map((part,i)=>part.crop&&<OriginalSlice key={i} surface={visible.surface} crop={part.crop} left={part.crop.left} right={part.crop.right}/>)}</details>}{segments.map(s=><p key={s.ordinal}>段落 {s.ordinal+1} · {s.data?'译文 v'+s.revision:'尚无译文'} {s.document_id&&<a href={'/?'+new URLSearchParams({paper:paperId,tab:'chinese',document:s.document_id,saved:'1'})} target="_blank" rel="noopener noreferrer">更正与历史 ↗</a>}</p>)}<button onClick={()=>onEvidence(file.id,page)}>打开原 PDF 此页 / 批注</button></details></>}
 </section>;
}
