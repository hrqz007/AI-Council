// Display-only mapping. Exact text coverage and non-overlapping geometry are
// required before inserting Chinese between slices of the original PDF page.
export type PdfTextBox={text:string;top:number;bottom:number;rotated?:boolean};
export type PdfParallelPart={top:number;bottom:number;blockIndexes:number[]};
export type PdfParallelPlan={parts:PdfParallelPart[];reason:string;matched:boolean};
export const normalizedPdfText=(s:string)=>s.normalize('NFKC').replace(/[\s\u0000\u00ad]/gu,'');
export function pdfTextBoxes(content:any,viewport:any):PdfTextBox[]{
 return content.items.filter((i:any)=>typeof i.str==='string').map((i:any)=>{
  const t=i.transform,[,y]=viewport.convertToViewportPoint(t[4],t[5]),h=Math.hypot(t[2],t[3]),style=content.styles[i.fontName];
  return {text:i.str,top:y-h*Math.max(.8,style?.ascent??.9)-1,bottom:y-h*Math.min(0,style?.descent??-.2)+1,rotated:viewport.rotation!==0||style?.vertical||Math.abs(t[1])>h*.05};
 });
}
export function planPdfParallel(boxes:PdfTextBox[],sources:string[],height:number,complete:boolean):PdfParallelPlan{
 const whole=(reason:string,matched=false)=>({parts:[{top:0,bottom:height,blockIndexes:sources.map((_,i)=>i)}],reason,matched});
 if(!complete)return whole('本页译文尚未全部加载，保留整页原文与已保存译文。');
 if(!boxes.length||boxes.length>20000||sources.length>40)return whole('此页无法可靠分段，保留整页对照。');
 const spans:{start:number;end:number;box:PdfTextBox}[]=[];let full='';
 for(const box of boxes){const s=normalizedPdfText(box.text);if(!s)continue;spans.push({start:full.length,end:full.length+s.length,box});full+=s;if(full.length>200000)return whole('此页文字层较大，保留整页对照。')}
 const text=sources.map(normalizedPdfText);
 if(!full||text.some(s=>!s)||text.join('')!==full)return whole('已保存原文与当前文字层无法完整对应，保留整页对照。');
 if(spans.some(s=>s.box.rotated||![s.box.top,s.box.bottom].every(Number.isFinite)))return whole('此页含旋转文字或复杂布局，保留整页对照。',true);
 if(text.length===1)return whole('本页译文保存为一个整体，保留整页对照。',true);
 let at=0;
 const bounds=text.map(t=>{const end=at+t.length,items=spans.filter(s=>s.start<end&&s.end>at);at=end;return {top:Math.min(...items.map(s=>s.box.top)),bottom:Math.max(...items.map(s=>s.box.bottom))}});
 const cuts:number[]=[];
 for(let i=0;i<bounds.length-1;i++){
  const bottom=Math.max(...bounds.slice(0,i+1).map(b=>b.bottom)),top=Math.min(...bounds.slice(i+1).map(b=>b.top));
  // Two columns, overlapping lines and large potential figure regions are not guessed.
  if(top-bottom<2||top-bottom>40||bottom<0||top>height)return whole('此页分栏或段落位置交错，保留整页对照。',true);
  cuts.push((top+bottom)/2);
 }
 return {parts:text.map((_,i)=>({top:i?cuts[i-1]:0,bottom:i<cuts.length?cuts[i]:height,blockIndexes:[i]})),reason:'按已保存译文段落对照；原文使用 PDF 原始图像。',matched:true};
}

// A cut is accepted only across a full-width empty raster row. Graphics/text
// that cross the proposed boundary force an honest whole-page fallback.
export function refinePdfCuts(plan:PdfParallelPlan,width:number,height:number,pixels:Uint8ClampedArray,scale:number):PdfParallelPlan{
 if(plan.parts.length<2)return plan;
 const cuts:number[]=[];
 for(const part of plan.parts.slice(0,-1)){
  const center=Math.round(part.bottom*scale),radius=Math.max(2,Math.floor(scale*2));let best:number|null=null;
  for(let delta=0;delta<=radius&&best===null;delta++)for(const y of delta?[center-delta,center+delta]:[center]){
   if(y<2||y>=height-2)continue;let clear=true;
   for(let row=y-1;row<=y+1&&clear;row++)for(let x=0;x<width;x++){const p=(row*width+x)*4;if(pixels[p]<248||pixels[p+1]<248||pixels[p+2]<248){clear=false;break}}
   if(clear){best=y;break}
  }
  if(best===null)return {parts:[{top:0,bottom:height/scale,blockIndexes:plan.parts.flatMap(p=>p.blockIndexes)}],reason:'图表或文字跨越分段位置，保留整页对照。',matched:plan.matched};
  cuts.push(best/scale);
 }
 return {...plan,parts:plan.parts.map((p,i)=>({...p,top:i?cuts[i-1]:0,bottom:i<cuts.length?cuts[i]:height/scale}))};
}
