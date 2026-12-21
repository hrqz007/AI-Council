'use client';
import {useLayoutEffect,useRef,type CSSProperties} from 'react';
import Markdown from './markdown';
import SelectionLayer from './selection-layer';
import TranslationText from './translation-text';
import {sourcePreservationReason} from '../lib/translation-source';
import type {ReadingRect} from '../lib/pdf-reading-layout';
import type {FacsimilePage} from '../lib/facsimile-page';

export function OriginalSlice({surface,crop,left,right,textContent,viewport,selectable=true}:{surface:HTMLCanvasElement;crop:ReadingRect;left:number;right:number;textContent?:any;viewport?:any;selectable?:boolean}){
 const ref=useRef<HTMLCanvasElement>(null),x=Math.floor(left),w=Math.ceil(right)-x,y=Math.floor(crop.top),h=Math.ceil(crop.bottom)-y;
 useLayoutEffect(()=>{const c=ref.current;if(!c||w<1||h<1)return;c.width=w;c.height=h;const ctx=c.getContext('2d');if(!ctx)return;ctx.fillStyle='#ffffff';ctx.fillRect(0,0,w,h);const sx=Math.floor(crop.left),sw=Math.ceil(crop.right)-sx;ctx.drawImage(surface,sx,y,sw,h,sx-x,0,sw,h)},[surface,x,y,w,h,crop.left,crop.right]);
 return <div className="original-crop" style={{position:"relative"}}><canvas ref={ref} className="facsimile-original" data-slice-x={x} data-slice-y={y} data-crop-left={Math.floor(crop.left)} data-crop-right={Math.ceil(crop.right)} role="img" aria-label="PDF 原始图文（保留图表、字体与公式）" style={{aspectRatio:w/h}}/>{selectable&&textContent&&<SelectionLayer content={textContent} viewport={viewport} crop={crop} left={x} width={w}/>}</div>;
}
export default function FacsimileSheet({page,pdfSha,fontSize=16,zoom=1,selectable=true,zhScale=.76}:{page:FacsimilePage;pdfSha:string;fontSize?:number;zoom?:number;selectable?:boolean;zhScale?:number}){
 const ref=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const sheet=ref.current;if(!sheet)return;let live=true,width=0;
  const fit=()=>{if(!live)return;for(const box of sheet.querySelectorAll<HTMLElement>('.math-display')){
   const math=box.querySelector<HTMLElement>('.katex-display');if(!math)continue;
   math.style.fontSize='';const available=box.clientWidth,needed=math.scrollWidth;
   if(available>0&&needed>available)math.style.fontSize=(available/needed*99.5)+'%';
  }};
  fit();void document.fonts.ready.then(fit);
  const observer=new ResizeObserver(()=>{const next=sheet.clientWidth;if(next!==width){width=next;fit()}});observer.observe(sheet);
  return()=>{live=false;observer.disconnect()};
 },[page,fontSize,zoom]);
 const blocks=page.blocks,bodyWidth=page.reading.contentWidth/page.bodyFont*fontSize;
 return <div ref={ref} className="facsimile-sheet" style={{width:(bodyWidth/0.84)*zoom+'px',maxWidth:zoom===1?'100%':'none','--zh-scale':zhScale,'--latin-scale':1/zhScale+'em'} as CSSProperties}>
 <div className="facsimile-document">{page.reading.groups.map((group,i)=><div className={'facsimile-group'+(group.lanes.length>1?' facsimile-columns':'')} key={i} style={{gridTemplateColumns:group.lanes.map(l=>(l.right-l.left)+'fr').join(' '),columnGap:group.gap+'%'}}>
 {group.lanes.map((lane,j)=><div className="facsimile-lane" key={j} style={{'--facsimile-type':(page.bodyFont/(lane.right-lane.left)*100)+'cqw'} as CSSProperties}>
 {lane.parts.map((part,k)=>{const translated=part.blockIndexes.filter(n=>{const b=blocks[n];return !(b.source===b.zh&&sourcePreservationReason(b.source))});return <div className="facsimile-section" key={k}>
 {part.crop&&<OriginalSlice textContent={page.textContent} viewport={page.viewport} selectable={selectable} surface={page.surface} crop={part.crop} left={lane.left} right={lane.right}/>}
 {!part.plain&&(translated.length>0||part.missing)&&<div className="facsimile-translation" lang="zh-CN" aria-label="对应中文译文">{translated.map(n=>{const b=blocks[n];return <section key={b.id}><TranslationText block={b} pdfSha={pdfSha}/>{b.explanation&&<details><summary>译文说明</summary><Markdown body={b.explanation}/></details>}</section>})}{part.missing&&<p className="facsimile-pending">此段译文尚未保存。</p>}</div>}
 </div>})}</div>)}
 </div>)}</div>
 </div>;
}
