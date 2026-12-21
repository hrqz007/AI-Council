'use client';
import {useEffect,useRef,useState} from 'react';
import {openVerifiedPdf} from '../lib/verified-pdf';

// Read-only rendering of the exact authenticated PDF. No OCR, crop inference or paid calls.
export default function TranslationPdfPage({file,page}:{file:any;page:number}){
 const canvas=useRef<HTMLCanvasElement>(null),pdf=useRef<any>(null),render=useRef<any>(null),[ready,setReady]=useState(false),[status,setStatus]=useState('正在读取原始 PDF…'),[error,setError]=useState(''),[zoom,setZoom]=useState(1),[ratio,setRatio]=useState(1/1.414);
 useEffect(()=>{let live=true;const controller=new AbortController();let close:(()=>Promise<void>)|undefined;setReady(false);setError('');setStatus('正在核验 PDF 原始字节…');
  (async()=>{try{const opened=await openVerifiedPdf(file,controller.signal);close=opened.close;if(!live){await close();return}const d=opened.pdf;pdf.current=d;setReady(true);setStatus('原 PDF · 字节数与 SHA256 已核验')}
  catch(e:any){if(live)setError(e.message)}})();
  return()=>{live=false;controller.abort();render.current?.cancel();void close?.();pdf.current=null};
 },[file.id,file.sha256,file.size_bytes]);
 useEffect(()=>{if(!ready)return;let live=true;render.current?.cancel();setError('');
  (async()=>{try{if(page<1||page>pdf.current.numPages)throw Error('此 PDF 没有对应页码');const pg=await pdf.current.getPage(page);if(!live||!canvas.current)return;const vp=pg.getViewport({scale:1.7}),c=canvas.current,dpr=Math.min(window.devicePixelRatio||1,1.5);setRatio(vp.width/vp.height);c.width=Math.ceil(vp.width*dpr);c.height=Math.ceil(vp.height*dpr);const t=pg.render({canvas:c,canvasContext:c.getContext('2d'),viewport:vp,transform:dpr===1?undefined:[dpr,0,0,dpr,0,0]});render.current=t;await t.promise;if(live)setStatus('原 PDF 第 '+page+' 页 · 图片、表格与公式保留')}
  catch(e:any){if(live&&e.name!=='RenderingCancelledException')setError(e.message)}})();return()=>{live=false;render.current?.cancel()};
 },[ready,page]);
 return <section className="reader-pdf-original" aria-label={'原始 PDF 第 '+page+' 页'}><header><div><b>PDF 原文</b><span>{error?'原文未完成加载':status}</span></div><label>显示比例<select value={zoom} onChange={e=>setZoom(Number(e.target.value))}><option value={1}>适合宽度</option><option value={1.3}>130%</option><option value={1.6}>160%</option></select></label></header>{error&&<p className="alert error" role="alert">{error}</p>}<div className="reader-pdf-scroll"><div className="reader-pdf-sheet" style={{width:zoom*100+'%',aspectRatio:ratio}}><canvas ref={canvas} aria-label={'包含图表的原始 PDF 第 '+page+' 页'}/></div></div><p className="reader-pdf-caption">下方为本页中文译文。保留 PDF 原始图文，不对图表位置作推测；图片内部文字未自动翻译。批注请使用“打开 PDF 此页”。</p></section>;
}
