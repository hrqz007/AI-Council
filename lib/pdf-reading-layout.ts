// Display geometry only. Saved PDF regions, text, translations and checksums
// never change. Remove empty raster margins, then restore the source columns.
export type ReadingRect={left:number;top:number;right:number;bottom:number};
export type ReadingPart=ReadingRect&{blockIndexes:number[];plain?:boolean;missing?:boolean;crop?:ReadingRect|null;textScale?:number};
export type ReadingLane={left:number;right:number;parts:ReadingPart[]};
export type ReadingGroup={lanes:ReadingLane[];gap:number};
export function inkBounds(pixels:Uint8ClampedArray,width:number,height:number,rect:ReadingRect):ReadingRect|null{
 const x0=Math.max(0,Math.floor(rect.left)),x1=Math.min(width,Math.ceil(rect.right)),y0=Math.max(0,Math.floor(rect.top)),y1=Math.min(height,Math.ceil(rect.bottom));
 let left=x1,right=x0,top=y1,bottom=y0;
 for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
  const p=(y*width+x)*4;
  if(pixels[p+3]>0&&(pixels[p]<252||pixels[p+1]<252||pixels[p+2]<252)){left=Math.min(left,x);right=Math.max(right,x+1);top=Math.min(top,y);bottom=Math.max(bottom,y+1)}
 }
 return right>left&&bottom>top?{left:Math.max(x0,left-2),right:Math.min(x1,right+2),top:Math.max(y0,top-2),bottom:Math.min(y1,bottom+2)}:null;
}
export function pdfBodyFontSize(content:any,scale:number):number{
 const values=content.items.filter((i:any)=>i.str?.trim()&&i.transform?.length===6).map((i:any)=>({size:Math.hypot(i.transform[2],i.transform[3])*scale,weight:Math.min(100,i.str.trim().length)})).filter((x:any)=>x.size>=5*scale&&x.size<=24*scale).sort((a:any,b:any)=>a.size-b.size);
 let left=values.reduce((n:number,x:any)=>n+x.weight,0)/2;
 for(const v of values){left-=v.weight;if(left<=0)return v.size}
 return 10*scale;
}
export function readingColumnGroups(input:ReadingPart[],width:number,height:number,pixels:Uint8ClampedArray){
 const parts=input.map(p=>({...p,crop:inkBounds(pixels,width,height,p)})).filter(p=>p.crop||p.blockIndexes.length||p.missing);
 const notes=parts.filter(p=>p.plain&&p.right-p.left<width*.18),body=parts.filter(p=>!notes.includes(p));
 const crops=body.map(p=>p.crop||p);
 const left=crops.length?Math.min(...crops.map(p=>p.left)):0,right=crops.length?Math.max(...crops.map(p=>p.right)):width;
 const contentWidth=Math.max(1,right-left),groups:ReadingGroup[]=[];let lanes:ReadingLane[]=[];
 const flush=()=>{if(!lanes.length)return;const gap=lanes.length>1?Math.max(0,lanes[1].left-lanes[0].right)/contentWidth*100:0;groups.push({lanes,gap:Math.min(10,gap)});lanes=[]};
 for(const part of body){
  if(part.right-part.left>=width*.72){flush();groups.push({lanes:[{left,right,parts:[part]}],gap:0});continue}
  const crop=part.crop||part;
  const lane=lanes.find(l=>{const p=l.parts[0];return Math.min(part.right,p.right)-Math.max(part.left,p.left)>.6*Math.min(part.right-part.left,p.right-p.left)});
  if(lane&&lanes.indexOf(lane)!==lanes.length-1){flush();lanes.push({left:crop.left,right:crop.right,parts:[part]})}
  else if(lane){lane.parts.push(part);lane.left=Math.min(lane.left,crop.left);lane.right=Math.max(lane.right,crop.right)}
  else {if(lanes.length>=3)flush();lanes.push({left:crop.left,right:crop.right,parts:[part]})}
 }
 flush();return {groups,notes,contentWidth,left,right};
}
