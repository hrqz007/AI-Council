import {pdfFlowCells,type FlowCell} from './pdf-flow-layout';
import {translationLayout} from './translation-contracts';

export const AGENT_ALIGNMENT='agent-paragraph-v1' as const;
type Rect={x:number;y:number;width:number;height:number};
type Region=Rect&{ordinals:number[]};
const right=(r:Rect)=>r.x+r.width,bottom=(r:Rect)=>r.y+r.height;
const overlaps=(a:Rect,b:Rect)=>a.x<right(b)&&right(a)>b.x&&a.y<bottom(b)&&bottom(a)>b.y;

// The server extracts stable source IDs without a model or a rasterizer. Page
// pixels are partitioned completely; the renderer later checks graphical cuts.
export function agentSourcePage(content:any,viewport:any,page:number,scale:number){
 const width=Math.ceil(viewport.width),height=Math.ceil(viewport.height),cells=pdfFlowCells(content,viewport).filter(c=>c.text.trim());
 if(cells.length>20000)throw Error('页面文字项过多');
 const leaves:{rect:Rect;cells:FlowCell[]}[]=[];
 const text=(items:FlowCell[])=>items.map(c=>c.text+(c.eol?'\n':' ')).join('').replace(/\u0000/g,'').trim();
 const median=(a:number[])=>a.length?a.sort((a,b)=>a-b)[Math.floor(a.length/2)]:0;
 function visit(rect:Rect,items:FlowCell[],depth:number){
  const leaf=()=>leaves.push({rect,cells:items});
  if(items.every(c=>c.vertical)||depth>=12||leaves.length>=79||text(items).length<100)return leaf();
  const gaps=(axis:'x'|'y')=>{
   const spans=items.map(c=>axis==='x'?[c.x,c.right]:[c.y,c.bottom]).sort((a,b)=>a[0]-b[0]);
   const result:{start:number;end:number;at:number}[]=[];let end=spans[0]?.[1]??0;
   for(const s of spans.slice(1)){if(s[0]>end+2)result.push({start:end,end:s[0],at:Math.floor((end+s[0])/2)});end=Math.max(end,s[1])}return result;
  };
  const xCuts=gaps('x').filter(g=>{
   const first=items.filter(c=>c.right<=g.at),second=items.filter(c=>c.x>=g.at);
   if(!first.length||!second.length||g.end-g.start<4*scale)return false;
   if(first.every(c=>c.vertical)||second.every(c=>c.vertical))return true;
   return g.end-g.start>=12*scale&&g.at>rect.x+rect.width*.2&&g.at<right(rect)-rect.width*.2&&text(first).length>160&&text(second).length>160;
  }).sort((a,b)=>(b.end-b.start)-(a.end-a.start));
  let axis:'x'|'y'='x',at=xCuts[0]?.at;
  if(at===undefined){
   axis='y';const gapsY=gaps('y'),regular=median(gapsY.map(g=>g.end-g.start)),left=Math.min(...items.map(c=>c.x));
   const candidates=gapsY.filter(g=>{
    const below=items.filter(c=>c.y>=g.at),firstTop=Math.min(...below.map(c=>c.y)),first=below.filter(c=>c.y<firstTop+3*scale),firstLeft=Math.min(...first.map(c=>c.x)),indent=firstLeft-left;
    const after=below.filter(c=>c.y>=firstTop+3*scale),nextTop=Math.min(...after.map(c=>c.y)),next=after.filter(c=>c.y<nextTop+3*scale),nextLeft=Math.min(...next.map(c=>c.x));
    const lineText=(line:FlowCell[])=>[...line].sort((a,b)=>a.x-b.x).map(c=>c.text).join(' ').trim(),firstText=lineText(first);
    const bullet=/^[•●▪◦‣]/.test(firstText);
    const above=items.filter(c=>c.bottom<=g.at),priorBottom=Math.max(...above.map(c=>c.bottom)),prior=above.filter(c=>c.bottom>priorBottom-3*scale),priorLeft=Math.min(...prior.map(c=>c.x));
    // A hanging list indent continues the same item; only its bullet starts a
    // new item. Ordinary first-line indents return to the left on the next line.
    const firstLineIndent=indent>=6*scale&&indent<=40*scale&&next.length>0&&firstLeft-nextLeft>=5*scale&&firstLeft-priorLeft>=5*scale&&!/^[•●▪◦‣]/.test(lineText(next))&&!/^[•●▪◦‣]/.test(lineText(prior));
    return g.end-g.start>=Math.max(5*scale,regular*1.55)||bullet||firstLineIndent;
   });
   // Prefer paragraph gaps, then balance the subdivision to bound recursion.
   candidates.sort((a,b)=>Math.abs(a.at-(rect.y+rect.height/2))-Math.abs(b.at-(rect.y+rect.height/2)));at=candidates[0]?.at;
  }
  if(at===undefined)return leaf();
  const first=items.filter(c=>axis==='x'?c.right<=at!:c.bottom<=at!),set=new Set(first),second=items.filter(c=>!set.has(c));
  if(!first.length||!second.length)return leaf();
  if(axis==='x'){visit({...rect,width:at-rect.x},first,depth+1);visit({...rect,x:at,width:right(rect)-at},second,depth+1)}
  else{visit({...rect,height:at-rect.y},first,depth+1);visit({...rect,y:at,height:bottom(rect)-at},second,depth+1)}
 }
 visit({x:0,y:0,width,height},cells,0);
 const blocks:{id:string;page:number;heading:string;source:string}[]=[];
 const regions=leaves.map(({rect,cells})=>{const source=text(cells),ordinals:number[]=[];
  if(/[A-Za-z]{3}/.test(source)&&!cells.every(c=>c.vertical)){
   if(source.length>10000)throw Error('单个原文区域超过10000字符，需人工核对版面');
   const ordinal=blocks.length;ordinals.push(ordinal);blocks.push({id:`p${page}-b${ordinal}`,page,heading:`第 ${page} 页 · 对照段落 ${ordinal+1}`,source});
  }return {...rect,ordinals};
 });
 const layout=translationLayout.parse({page,width,height,scale,alignment:AGENT_ALIGNMENT,regions});
 return {blocks,layout};
}

// Text geometry alone cannot see figures. Merge regions whenever a proposed
// shared edge crosses real ink, then absorb intersecting cells so every pixel
// remains covered exactly once. Both the reader and PDF export use this result.
export function safeAgentRegions(input:Region[],pixels:Uint8ClampedArray,width:number,height:number):Region[]{
 let regions=input.map(r=>({...r,ordinals:[...r.ordinals]}));
 const ink=(x:number,y:number)=>{if(x<0||x>=width||y<0||y>=height)return false;const p=(y*width+x)*4;return pixels[p+3]>0&&(pixels[p]<248||pixels[p+1]<248||pixels[p+2]<248)};
 const unsafe=(a:Region,b:Region)=>{
  if(right(a)===b.x||right(b)===a.x){const x=right(a)===b.x?b.x:a.x;for(let y=Math.max(a.y,b.y);y<Math.min(bottom(a),bottom(b));y++)if(ink(x-1,y)||ink(x,y))return true}
  if(bottom(a)===b.y||bottom(b)===a.y){const y=bottom(a)===b.y?b.y:a.y;for(let x=Math.max(a.x,b.x);x<Math.min(right(a),right(b));x++)if(ink(x,y-1)||ink(x,y))return true}
  return false;
 };
 for(;;){let pair:number[]|undefined;for(let i=0;i<regions.length&&!pair;i++)for(let j=i+1;j<regions.length;j++)if(unsafe(regions[i],regions[j])){pair=[i,j];break}if(!pair)return regions;
  const picked=new Set(pair);let rect:Rect;
  for(;;){const selected=[...picked].map(i=>regions[i]),x=Math.min(...selected.map(r=>r.x)),y=Math.min(...selected.map(r=>r.y));rect={x,y,width:Math.max(...selected.map(right))-x,height:Math.max(...selected.map(bottom))-y};const count=picked.size;regions.forEach((r,i)=>{if(overlaps(rect,r))picked.add(i)});if(picked.size===count)break}
  const first=Math.min(...picked),merged={...rect!,ordinals:[...picked].flatMap(i=>regions[i].ordinals).sort((a,b)=>a-b)};regions=regions.flatMap((r,i)=>i===first?[merged]:picked.has(i)?[]:[r]);
 }
}
