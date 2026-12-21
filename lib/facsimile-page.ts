import {planPdfParallel,refinePdfCuts,pdfTextBoxes,type PdfParallelPlan,type PdfParallelPart} from './pdf-parallel-layout';
import {translationLayout} from './translation-contracts';
import {AGENT_ALIGNMENT,safeAgentRegions} from './agent-translation-layout';
import {readingColumnGroups,pdfBodyFontSize} from './pdf-reading-layout';
type DisplayPlan=Omit<PdfParallelPlan,'parts'>&{parts:(PdfParallelPart&{left?:number;right?:number;missing?:boolean;plain?:boolean})[]};

export async function renderFacsimilePage(pdf:any,page:number,segments:any[],layout:any,completePage:boolean,{signal,canvasFactory=()=>document.createElement('canvas')}:{signal?:AbortSignal;canvasFactory?:()=>HTMLCanvasElement}={}){
 const blocks=segments.flatMap(s=>s.data?.blocks?.map((b:any)=>({...b,ordinal:s.ordinal,revision:s.revision,document_id:s.document_id}))||[]),sources=blocks.map(b=>b.source);
   if(page<1||page>pdf.numPages)throw Error('PDF 没有对应页码');const pg=await pdf.getPage(page);signal?.throwIfAborted();
   const unit=pg.getViewport({scale:1});if(!Number.isFinite(unit.width)||!Number.isFinite(unit.height)||unit.width<1||unit.height<1)throw Error('PDF 页面尺寸无效');
   // One page, at most 3 million pixels. No full-document raster in memory.
   const saved=layout?translationLayout.parse(layout):null,scale=saved?.scale??Math.min(2.2,1800/unit.width,Math.sqrt(3000000/(unit.width*unit.height))),vp=pg.getViewport({scale}),surface=canvasFactory();
   surface.width=Math.ceil(vp.width);surface.height=Math.ceil(vp.height);if(saved&&(surface.width!==saved.width||surface.height!==saved.height))throw Error('PDF 尺寸与保存的布局不一致，未裁切显示');const ctx=surface.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('浏览器无法创建 PDF 画布');
   const task=pg.render({canvas:surface,canvasContext:ctx,viewport:vp,background:'#ffffff',annotationMode:0});const cancel=()=>task.cancel();signal?.addEventListener('abort',cancel,{once:true});try{await task.promise}finally{signal?.removeEventListener('abort',cancel)}signal?.throwIfAborted();
   const content=await pg.getTextContent();signal?.throwIfAborted();
   let plan:DisplayPlan={parts:[{top:0,bottom:unit.height,blockIndexes:blocks.map((_,i)=>i)}],matched:false,reason:'保留整页原文与已保存译文。'};
   if(saved){const regions=saved.alignment===AGENT_ALIGNMENT?safeAgentRegions(saved.regions,ctx.getImageData(0,0,surface.width,surface.height).data,surface.width,surface.height):saved.regions;plan={matched:true,reason:saved.alignment===AGENT_ALIGNMENT?(regions.length<saved.regions.length?'原文编号已核对；跨越图表的相邻区域合并显示，保留全部原图和对应译文。':'按系统提取的原文编号和位置逐段对照。'):saved.regions.length===1?'本页按整页关联，中文集中显示在原页之后。':'新版按 PDF 内容分区保存，原文与对应译文连续排列。',parts:regions.map(r=>({top:r.y/scale,bottom:(r.y+r.height)/scale,left:r.x,right:r.x+r.width,plain:!r.ordinals.length,missing:r.ordinals.some(o=>!blocks.some(b=>b.ordinal===o)),blockIndexes:r.ordinals.flatMap(o=>blocks.map((b,i)=>b.ordinal===o?i:-1).filter(i=>i>=0))}))}}else try{
    const boxes=pdfTextBoxes(content,unit);
    plan=planPdfParallel(boxes,sources,unit.height,completePage&&blocks.every(b=>b.page===page));
    if(plan.parts.length>1)plan=refinePdfCuts(plan,surface.width,surface.height,ctx.getImageData(0,0,surface.width,surface.height).data,scale);
   }catch{plan.reason='文字定位暂不可用，完整 PDF 仍可阅读。'}
   if(saved&&!segments.length&&layout?.regions.every((r:any)=>!r.ordinals.length)&&!completePage)plan.parts=plan.parts.map(part=>({...part,plain:false,missing:true}));
   if(!saved&&!completePage)plan.parts=plan.parts.map(part=>({...part,missing:true}));
   const reading=readingColumnGroups(plan.parts.map(part=>({...part,top:Math.round(part.top*scale),bottom:Math.round(part.bottom*scale),left:part.left??0,right:part.right??surface.width})),surface.width,surface.height,ctx.getImageData(0,0,surface.width,surface.height).data);
 return {surface,plan,scale,reading,textContent:content,viewport:vp,bodyFont:pdfBodyFontSize(content,scale),blocks};
}
export type FacsimilePage=Awaited<ReturnType<typeof renderFacsimilePage>>;
