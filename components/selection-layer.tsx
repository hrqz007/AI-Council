import {useLayoutEffect,useRef} from 'react';
import {TextLayer} from 'pdfjs-dist';
import {pdfFlowCells} from '../lib/pdf-flow-layout';

// Render only the text belonging to this crop. Cloning a full-page text layer
// into every crop would duplicate hidden text in cross-paragraph selections.
export default function SelectionLayer({content,viewport,crop,left,width}:{content:any;viewport:any;crop:any;left:number;width:number}){
 const host=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const node=host.current;if(!node)return;const inner=document.createElement('div');inner.className='textLayer';node.appendChild(inner);
  const items=content.items.filter((item:any)=>{
   if(typeof item.str!=='string'||!item.str.trim())return false;
   const cell=pdfFlowCells({...content,items:[item]},viewport)[0];if(!cell)return false;
   const x=(cell.x+cell.right)/2,y=(cell.y+cell.bottom)/2;
   return x>=crop.left&&x<=crop.right&&y>=crop.top&&y<=crop.bottom;
  });
  const totalScale=viewport.scale*(viewport.userUnit||1);
  node.dataset.sourceContext=items.map((item:any)=>item.str+(item.hasEOL?'\n':' ')).join('').trim();
  inner.style.setProperty('--total-scale-factor',String(totalScale));
  const layer=new TextLayer({textContentSource:{...content,items},container:inner,viewport});
  // PDF.js normally inherits sizing variables from its full viewer. This
  // cropped reader supplies explicit unrotated dimensions and then rotates
  // the complete layer before applying the same crop/scale as the canvas.
  inner.style.width=(viewport.rawDims.pageWidth*totalScale)+'px';
  inner.style.height=(viewport.rawDims.pageHeight*totalScale)+'px';
  const rotate=viewport.rotation===90?' rotate(90deg) translateY(-100%)':viewport.rotation===180?' rotate(180deg) translate(-100%,-100%)':viewport.rotation===270?' rotate(270deg) translateX(-100%)':'';
  const resize=()=>{const scale=node.clientWidth/width;inner.style.transform='translate('+(-left*scale)+'px,'+(-Math.floor(crop.top)*scale)+'px) scale('+scale+')'+rotate};
  resize();const observer=new ResizeObserver(resize);observer.observe(node);
  layer.render().then(resize).catch(()=>{});
  return()=>{observer.disconnect();layer.cancel();inner.remove()};
 },[content,viewport,crop,left,width]);
 return <div ref={host} className="selection-layer" data-capture-ignore="true"/>;
}
