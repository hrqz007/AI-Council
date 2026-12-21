import {splitTranslationPage,type SourceChunk} from './translation-contracts';

export type FlowCell={text:string;eol:boolean;x:number;y:number;right:number;bottom:number;vertical:boolean};
export type FlowRegion={x:number;y:number;width:number;height:number;source:string;translate:boolean};
type Rect={x:number;y:number;right:number;bottom:number};
export const FLOW_LAYOUT_VERSION='paragraph-v2';

// Recursive whitespace segmentation. Every page pixel belongs to exactly one
// leaf; a cut may not cross a text item's box. No OCR/model inference is used.
export function pdfFlowRegions(cells:FlowCell[],rgba:Uint8ClampedArray,width:number,height:number):FlowRegion[]{
 if(width*height>3100000||cells.length>20000)throw Error('PDF 页面超过布局处理上限');
 const stride=width+1,ink=new Uint32Array((width+1)*(height+1));
 for(let y=0;y<height;y++){let sum=0;for(let x=0;x<width;x++){const i=(y*width+x)*4;sum+=rgba[i]<245||rgba[i+1]<245||rgba[i+2]<245?1:0;ink[(y+1)*stride+x+1]=ink[y*stride+x+1]+sum}}
 const count=(r:Rect)=>ink[r.bottom*stride+r.right]-ink[r.y*stride+r.right]-ink[r.bottom*stride+r.x]+ink[r.y*stride+r.x];
 const source=(items:FlowCell[])=>items.map(c=>c.text+(c.eol?'\n':' ')).join('').trim();
 const regions:FlowRegion[]=[];let leaves=0;
 const factor=width/612,minGap=Math.max(3,Math.round(5*factor));
 function visit(r:Rect,items:FlowCell[],depth:number){
  const text=source(items),chars=text.length;
  const leaf=()=>{leaves++;regions.push({x:r.x,y:r.y,width:r.right-r.x,height:r.bottom-r.y,source:text,translate:/[A-Za-z]{3}/.test(text)&&!items.every(c=>c.vertical)&&!/^\s*(?:https?:\/\/|arXiv:)[\s\S]{0,180}$/i.test(text)})};
  if(depth>=14||leaves>=79||chars<180||r.right-r.x<40||r.bottom-r.y<24){leaf();return}
  type Cut={axis:'x'|'y';at:number;gap:number;score:number};const cuts:Cut[]=[];
  for(const axis of ['x','y'] as const){
   const start=axis==='x'?r.x:r.y,end=axis==='x'?r.right:r.bottom;let begin=-1;
   for(let p=start;p<=end;p++){
    const clear=p<end&&count(axis==='x'?{...r,x:p,right:p+1}:{...r,y:p,bottom:p+1})===0;
    if(clear&&begin<0)begin=p;
    if(!clear&&begin>=0){const gap=p-begin,at=Math.floor((begin+p)/2);begin=-1;
     if(gap<(axis==='x'?Math.max(10,Math.round(12*factor)):minGap)||at-start<15*factor||end-at<15*factor)continue;
     if(items.some(c=>axis==='x'?c.x<at&&c.right>at:c.y<at&&c.bottom>at))continue;
     const first=items.filter(c=>axis==='x'?c.right<=at:c.bottom<=at),firstSet=new Set(first),second=items.filter(c=>!firstSet.has(c));
     if(!first.length||!second.length)continue;
     // Narrow marginal identifiers can be separated; normal columns need text on both sides.
     if(axis==='x'&&!first.every(c=>c.vertical)&&!second.every(c=>c.vertical)&&(source(first).length<160||source(second).length<160))continue;
     cuts.push({axis,at,gap,score:gap*(axis==='x'?1.35:1)});
    }
   }
  }
  cuts.sort((a,b)=>b.score-a.score);const cut=cuts[0];if(!cut){leaf();return}
  const first=cellsFor(items,cut.axis,cut.at),firstSet=new Set(first),second=items.filter(c=>!firstSet.has(c));
  if(cut.axis==='x'){visit({...r,right:cut.at},first,depth+1);visit({...r,x:cut.at},second,depth+1)}
  else{visit({...r,bottom:cut.at},first,depth+1);visit({...r,y:cut.at},second,depth+1)}
 }
 function cellsFor(items:FlowCell[],axis:'x'|'y',at:number){return items.filter(c=>axis==='x'?c.right<=at:c.bottom<=at)}
 visit({x:0,y:0,right:width,bottom:height},cells.filter(c=>c.text.trim()),0);return regions;
}
export function flowSourceChunks(regions:FlowRegion[],page:number,start:number):SourceChunk[]{
 const result:SourceChunk[]=[];for(const region of regions)if(region.translate)result.push(...splitTranslationPage(region.source,page,start+result.length));return result;
}
export async function renderPdfFlowPage(pg:any,onRender?:(task:any)=>void){
 const unit=pg.getViewport({scale:1});if(![unit.width,unit.height].every(n=>Number.isFinite(n)&&n>0))throw Error('PDF 页面尺寸无效');
 const scale=Math.min(2,1600/unit.width,Math.sqrt(3000000/(unit.width*unit.height))),vp=pg.getViewport({scale}),surface=document.createElement('canvas');surface.width=Math.ceil(vp.width);surface.height=Math.ceil(vp.height);
 const ctx=surface.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('浏览器无法创建 PDF 画布');
 const task=pg.render({canvas:surface,canvasContext:ctx,viewport:vp,background:'#ffffff',annotationMode:0});onRender?.(task);await task.promise;
 const content=await pg.getTextContent(),cells=pdfFlowCells(content,vp),regions=pdfFlowRegions(cells,ctx.getImageData(0,0,surface.width,surface.height).data,surface.width,surface.height);
 return {surface,regions,scale};
}
export function pdfFlowCells(content:any,viewport:any):FlowCell[]{
 return content.items.filter((i:any)=>typeof i.str==='string').map((i:any)=>{
  const t=i.transform,angle=Math.atan2(t[1],t[0]),h=Math.hypot(t[2],t[3]),a=content.styles[i.fontName]?.ascent??.9,d=content.styles[i.fontName]?.descent??-.2,points=[];
  for(const x of [0,i.width])for(const y of [h*a,h*d])points.push(viewport.convertToViewportPoint(t[4]+Math.cos(angle)*x-Math.sin(angle)*y,t[5]+Math.sin(angle)*x+Math.cos(angle)*y));
  return {text:i.str,eol:!!i.hasEOL,x:Math.max(0,Math.min(...points.map(p=>p[0]))-1),y:Math.max(0,Math.min(...points.map(p=>p[1]))-1),right:Math.min(viewport.width,Math.max(...points.map(p=>p[0]))+1),bottom:Math.min(viewport.height,Math.max(...points.map(p=>p[1]))+1),vertical:Math.abs(Math.sin(angle))>.1};
 });
}
