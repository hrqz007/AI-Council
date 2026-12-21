import type {FontKey} from './document-fonts';
import type {DocumentFontSelector} from './document-font-selection';
export type VectorGlyph={text:string;x:number;baseline:number;size:number;font:FontKey;color:[number,number,number]};
// Capture the browser's real, already-justified glyph positions. This avoids a
// second text layout engine changing wrapping or clipping the right column.
export function captureVectorText(sheet:HTMLElement,selectFont:DocumentFontSelector,onFallback?:(text:string)=>void){
 const bounds=sheet.getBoundingClientRect(),walker=document.createTreeWalker(sheet,NodeFilter.SHOW_TEXT),nodes:{node:Text;fallbacks:{start:number;end:number}[];color:string;shadow:string}[]=[],glyphs:VectorGlyph[]=[];
 const ctx=document.createElement('canvas').getContext('2d')!;
 while(walker.nextNode()){
  const node=walker.currentNode as Text,el=node.parentElement;
  if(!node.data.trim()||!el||el.closest('.katex,math,svg,pre,code,summary')||!el.closest('.facsimile-translation'))continue;
  const cs=getComputedStyle(el);if(cs.visibility==='hidden'||cs.display==='none'||!el.getClientRects().length)continue;
  const latin=cs.fontFamily.split(',')[0].includes('Owner Times'),bold=Number(cs.fontWeight)>=600,italic=cs.fontStyle==='italic';
  const font:FontKey=latin?(bold?(italic?'times-bolditalic':'times-bold'):(italic?'times-italic':'times')):'song';
  const size=parseFloat(cs.fontSize),rgb=cs.color.match(/[\d.]+/g)?.slice(0,3).map(v=>Number(v)/255)||[0,0,0];
  ctx.font=`${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const metrics=ctx.measureText('Hg国'),ascent=metrics.fontBoundingBoxAscent,descent=metrics.fontBoundingBoxDescent;
  const segments=new (Intl as any).Segmenter('en',{granularity:'grapheme'}).segment(node.data);
  const fallbacks:{start:number;end:number}[]=[];
  for(const segment of segments){
   const text=segment.segment,index=segment.index,range=document.createRange();range.setStart(node,index);range.setEnd(node,index+text.length);
   const rect=range.getBoundingClientRect();if(rect.width<.01||rect.height<.01||/[\r\n\t]/.test(text))continue;
   const baseline=rect.top-bounds.top+(rect.height-ascent-descent)/2+ascent;
   const selected=selectFont(text,font);
   if(!selected){fallbacks.push({start:index,end:index+text.length});onFallback?.(text);continue}
   glyphs.push({text,x:rect.left-bounds.left,baseline,size,font:selected,color:rgb as [number,number,number]});
  }
  nodes.push({node,fallbacks,color:cs.color,shadow:cs.textShadow});
 }
 // Hide vectorized text only, in this detached copy. Unsupported graphemes keep
 // their browser fallback and original color in the high-resolution snapshot.
 // Split at grapheme boundaries (including surrogate pairs/combining marks),
 // without making the rest of a paragraph raster or changing the saved text.
 for(const {node,fallbacks,color,shadow} of nodes){
  const span=document.createElement('span');span.style.color='transparent';span.style.textShadow='none';node.replaceWith(span);
  if(!fallbacks.length){span.appendChild(node);continue}
  let offset=0;
  for(const {start,end} of fallbacks){
   span.appendChild(document.createTextNode(node.data.slice(offset,start)));
   const visible=document.createElement('span');visible.style.color=color;visible.style.textShadow=shadow;
   visible.textContent=node.data.slice(start,end);span.appendChild(visible);offset=end;
  }
  span.appendChild(document.createTextNode(node.data.slice(offset)));
 }
 return glyphs;
}
