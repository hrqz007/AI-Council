import {PDFDocument,pushGraphicsState,popGraphicsState,rectangle,clip,endPath,concatTransformationMatrix,drawObject,beginText,endText,setFontAndSize,setFillingRgbColor,setTextMatrix,showText} from 'pdf-lib';

import fontkit from '@pdf-lib/fontkit';
import {documentFonts,type FontKey} from './document-fonts';
import type {VectorGlyph} from './vector-text';
import {createDocumentFontSelector} from './document-font-selection';

export type OriginalPlacement={x:number;y:number;width:number;height:number;pixelWidth:number;pixelHeight:number;sliceX:number;sliceY:number;cropLeft:number;cropRight:number};
export type VectorOriginal={pageNumber:number;transform:number[];slices:OriginalPlacement[]};

// Each original page becomes one complete bilingual page. Matching aspect
// ratios avoid the clipping introduced by slicing a two-column sheet onto A4.
export function pdfSheetSize(width:number,height:number){
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw Error('导出页面尺寸无效');
 const w=595.28,h=w*height/width;
 if(h>14400)throw Error('单页内容过长，无法完整写入 PDF');
 return {width:w,height:h};
}
export async function createFacsimilePdf(title:string,originalBytes:Uint8Array){
 const pdf=await PDFDocument.create();pdf.setTitle(title+' · 原貌中英对照');pdf.setCreator('Owner Research Forum');pdf.setProducer('Owner Research Forum original-layout reader');
 const original=await PDFDocument.load(originalBytes);
 pdf.registerFontkit(fontkit);
 const bytes=await documentFonts();
 const fonts=Object.fromEntries(await Promise.all(Object.entries(bytes).map(async([key,data])=>{
  // Fontkit's subset encoder corrupts this static Noto Serif SC glyf table.
  // Embed the single shared Chinese font in full; original PDF fonts stay intact.
  const dv=new DataView(data.buffer,data.byteOffset,data.byteLength);let subset=key!=='song';
  for(let i=0;i<dv.getUint16(4);i++){const offset=12+i*16;if(String.fromCharCode(...data.slice(offset,offset+4))==='OS/2'){const table=dv.getUint32(offset+8);subset=subset&&!(dv.getUint16(table+8)&0x100);break}}
  return [key,await pdf.embedFont(data,{subset,features:{liga:false,clig:false}})] as const;
 }))) as Record<FontKey,import('pdf-lib').PDFFont>;
 const selectFont=createDocumentFontSelector(fonts);
 let imageBytes=0;
 return {
  selectFont,
  async append(png:Uint8Array,width:number,height:number,source:VectorOriginal,text:VectorGlyph[]){
   const size=pdfSheetSize(width,height);imageBytes+=png.byteLength;
   if(imageBytes>160*1024*1024)throw Error('本次 PDF 超过 160 MiB，已停止生成，避免浏览器内存不足');
   const image=await pdf.embedPng(png);
   if(Math.abs(image.width/image.height-width/height)>.002)throw Error('导出图像与阅读页面比例不一致');
   const page=pdf.addPage([size.width,size.height]);page.drawImage(image,{x:0,y:0,...size});
   // The shared reader provides exact crop geometry. Preserve the source PDF's
   // content streams and fonts instead of upscaling its screen-resolution canvas.
   // PDF.js's viewport matrix handles rotation, CropBox offsets and UserUnit.
   const src=original.getPage(source.pageNumber-1),box=src.getMediaBox();
   if(source.slices.length&&src.node.Contents()){
    const embedded=await pdf.embedPage(src,{left:box.x,bottom:box.y,right:box.x+box.width,top:box.y+box.height},[1,0,0,1,0,0]);
    const name=page.node.newXObject('Original',embedded.ref),pt=size.width/width;
    const [a,b,c,d,e,f]=source.transform;
    for(const slice of source.slices){
     const sx=slice.width/slice.pixelWidth,sy=slice.height/slice.pixelHeight;
     const left=Math.max(slice.sliceX,slice.cropLeft),right=Math.min(slice.sliceX+slice.pixelWidth,slice.cropRight);
     const x=(slice.x+(left-slice.sliceX)*sx)*pt,y=size.height-(slice.y+slice.height)*pt,w=(right-left)*sx*pt,h=slice.height*pt;
     const matrix=[a*sx*pt,-b*sy*pt,c*sx*pt,-d*sy*pt,(slice.x+(e-slice.sliceX)*sx)*pt,size.height-(slice.y+(f-slice.sliceY)*sy)*pt];
     if(![x,y,w,h,...matrix].every(Number.isFinite)||w<=0||h<=0)throw Error('原文图文定位无效，已停止导出');
     page.pushOperators(pushGraphicsState(),rectangle(x,y,w,h),clip(),endPath(),concatTransformationMatrix(...matrix as [number,number,number,number,number,number]),drawObject(name),popGraphicsState());
    }
   }
   const pt=size.width/width,names=Object.fromEntries(Object.entries(fonts).map(([key,font])=>[key,page.node.newFontDictionary(key,font.ref)]));
   page.pushOperators(pushGraphicsState(),beginText());let style='';
   for(const g of text){
    const font=selectFont(g.text,g.font);
    // captureVectorText leaves unsupported graphemes in the image and must not
    // send them here. Keep this assertion to prevent silent .notdef encoding.
    if(!font)throw Error('特殊字符未保留网页外观，请刷新后重新导出');
    const next=font+':'+g.size+':'+g.color.join(',');
    if(next!==style){page.pushOperators(setFontAndSize(names[font],g.size*pt),setFillingRgbColor(...g.color));style=next}
    page.pushOperators(setTextMatrix(1,0,0,1,g.x*pt,size.height-g.baseline*pt),showText(fonts[font].encodeText(g.text)));
   }
   page.pushOperators(endText(),popGraphicsState());
   // Embed subsets only after the final page has contributed every glyph.
  },
  async finish(expectedPages:number){
   if(pdf.getPageCount()!==expectedPages||expectedPages<1)throw Error('PDF 页数不完整，已停止下载');
   return pdf.save({useObjectStreams:true,addDefaultPage:false});
  },
 };
}
