'use client';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {getFontEmbedCSS,toCanvas} from 'html-to-image';
import {captureVectorText} from '../lib/vector-text';
import {documentFonts,documentFontCSS} from '../lib/document-fonts';
import {api} from '../lib/forum-client';
import {openVerifiedPdf} from '../lib/verified-pdf';
import {renderFacsimilePage} from '../lib/facsimile-page';
import {createFacsimilePdf} from '../lib/facsimile-pdf';
import {facsimileCaptureFrame} from '../lib/facsimile-capture';
import FacsimileSheet from './facsimile-sheet';

type ExportOptions={jobId:string;file:any;reader:HTMLElement;fontSize:number;zhScale:number;signal:AbortSignal;onProgress:(message:string)=>void};
const pause=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
const pngBytes=(canvas:HTMLCanvasElement)=>new Promise<Uint8Array>((resolve,reject)=>canvas.toBlob(blob=>{if(!blob){reject(Error('浏览器无法生成完整页面图像'));return}blob.arrayBuffer().then(b=>resolve(new Uint8Array(b)),reject)},'image/png'));

// Capture the actual shared reader component with its computed fonts and styles.
// No translated text is re-typeset by the PDF writer, and no model is requested.
export async function exportFacsimilePdf({jobId,file,reader,fontSize,zhScale,signal,onProgress}:ExportOptions){
 signal.throwIfAborted();await documentFonts();const textFontCSS=await documentFontCSS();
 if(!file)throw Error('来源 PDF 暂不可用，无法导出原貌版面');
 const scroll=reader.querySelector<HTMLElement>('.facsimile-scroll')||reader.querySelector<HTMLElement>('.reader-content');
 const container=scroll||reader,computed=getComputedStyle(container);
 const width=Math.max(1,container.clientWidth-(parseFloat(computed.paddingLeft)||0)-(parseFloat(computed.paddingRight)||0)),viewportWidth=window.innerWidth;
 const zoom=Number((reader.querySelector('.facsimile-toolbar select') as unknown as {value?:string}|null)?.value)||1;
 const stage=document.createElement('div');
 stage.className=reader.className.replace(/reader-view-\S+/,'reader-view-facsimile');
 stage.dataset.theme=reader.dataset.theme;stage.dataset.spacing=reader.dataset.spacing;stage.setAttribute('aria-hidden','true');stage.inert=true;
 Object.assign(stage.style,{position:'fixed',left:'-100000px',top:'0',width:width+'px',minHeight:'0',margin:'0',padding:'0',pointerEvents:'none'});
 stage.style.setProperty('--reader-size',fontSize+'px');document.body.appendChild(stage);
 const root=createRoot(stage);let source:Awaited<ReturnType<typeof openVerifiedPdf>>|undefined;
 try{
  onProgress('正在读取全篇已保存译文…');
  const response=await api('translation_export',{job_id:jobId,format:'json',mode:'bilingual'},signal),snapshot=JSON.parse(response.body);
  if(snapshot.job.file_id!==file.id||snapshot.job.source_sha256!==file.sha256)throw Error('译文与来源 PDF 版本不一致，已停止导出');
  signal.throwIfAborted();onProgress('正在核验原 PDF 与字体…');
  source=await openVerifiedPdf(file,signal);
  const total=snapshot.job.pages;
  if(!Number.isInteger(total)||total<1||total>200||source.pdf.numPages!==total||snapshot.segments.length!==snapshot.job.total_chunks&&snapshot.job.translation_mode!=='UPLOADED')throw Error('全篇页数或段落不完整，已停止导出');
  const title=snapshot.paper.metadata.title_zh||snapshot.paper.metadata.title||'论文译文',writer=await createFacsimilePdf(title,await source.pdf.getData());
  let fallbackCount=0;const fallbackPages=new Set<number>();
  const assertCurrent=()=>{signal.throwIfAborted();if(window.innerWidth!==viewportWidth)throw Error('窗口宽度发生变化，已停止导出以保持版面一致，请在窗口大小固定后重新导出')};
  for(let pageNumber=1;pageNumber<=total;pageNumber++){
   assertCurrent();onProgress('正在生成第 '+pageNumber+' / '+total+' 页…');await pause();
   const segments=snapshot.segments.filter((s:any)=>s.page===pageNumber);
   const page=await renderFacsimilePage(source.pdf,pageNumber,segments,snapshot.page_layouts?.[pageNumber],(snapshot.job.translation_mode!=='UPLOADED'||segments.length>0)&&segments.every((s:any)=>s.state==='DONE'&&s.data),{signal});
   let canvas:HTMLCanvasElement|undefined;
   try{
    flushSync(()=>root.render(<FacsimileSheet selectable={false} zhScale={zhScale} page={page} pdfSha={file.sha256} fontSize={fontSize} zoom={zoom}/>));
    const sheet=stage.querySelector<HTMLElement>('.facsimile-sheet');if(!sheet)throw Error('阅读页面未能完成排版');
    // Only this detached export copy loses the reader's outer centering margin.
    // Padding inside .facsimile-document and the visible reader stay unchanged.
    sheet.style.margin='0px';
    // Force layout before FontFaceSet.ready so fonts used by this page are loaded.
    sheet.getBoundingClientRect();await document.fonts.ready;
    await Promise.all(Array.from(sheet.querySelectorAll('img')).map(img=>{img.loading='eager';return img.decode()}));assertCurrent();
    const bounds=sheet.getBoundingClientRect(),frame=facsimileCaptureFrame({width:bounds.width,height:bounds.height,clientWidth:sheet.clientWidth,clientHeight:sheet.clientHeight,scrollWidth:sheet.scrollWidth,scrollHeight:sheet.scrollHeight}),w=frame.width,h=frame.height;
    const slices=Array.from(sheet.querySelectorAll<HTMLCanvasElement>('.facsimile-original')).map(c=>{
     const r=c.getBoundingClientRect();
     const slice={x:r.left-bounds.left,y:r.top-bounds.top,width:r.width,height:r.height,pixelWidth:c.width,pixelHeight:c.height,sliceX:Number(c.dataset.sliceX),sliceY:Number(c.dataset.sliceY),cropLeft:Number(c.dataset.cropLeft),cropRight:Number(c.dataset.cropRight)};
     // Keep the same geometry while capturing only translations and the page.
     c.style.visibility='hidden';return slice;
    });
    const text=captureVectorText(sheet,writer.selectFont,()=>{fallbackCount++;fallbackPages.add(pageNumber)});
    const ratio=Math.min(3,Math.sqrt(24000000/(w*h)),16000/Math.max(w,h));
    if(!Number.isFinite(ratio)||ratio<1)throw Error('第 '+pageNumber+' 页版面过大，无法在当前浏览器完整导出');
    // Re-evaluate used families on every page: a later page can introduce a new
    // KaTeX font. html-to-image caches the font bytes, not this subset of families.
    const fontEmbedCSS=textFontCSS+'\n'+await getFontEmbedCSS(sheet,{preferredFontFormat:'woff2'});assertCurrent();
    if(/url\((?!["']?data:)[^)]*\)/i.test(fontEmbedCSS)||/base64,["']?\)/i.test(fontEmbedCSS))throw Error('公式字体未能完整加载，已停止导出');
    canvas=await toCanvas(sheet,{...frame,pixelRatio:ratio,backgroundColor:'#ffffff',fontEmbedCSS,skipAutoScale:true,includeQueryParams:true});assertCurrent();
    if(canvas.width!==Math.floor(w*ratio)||canvas.height!==Math.floor(h*ratio))throw Error('浏览器截断了导出页面，已停止下载');
    await writer.append(await pngBytes(canvas),w,h,{pageNumber,transform:page.viewport.transform,slices},text);assertCurrent();
   }finally{
    flushSync(()=>root.render(null));if(canvas){canvas.width=1;canvas.height=1}page.surface.width=1;page.surface.height=1;
    (await source.pdf.getPage(pageNumber)).cleanup();
   }
  }
  onProgress('正在整理 '+total+' 页 PDF…');await pause();assertCurrent();
  const bytes=await writer.finish(total);assertCurrent();
  const filename=title.replace(/[\x00-\x1f<>:"/\\|?*]/g,'_').slice(0,90)+'-原貌中英对照.pdf';
  return {bytes,filename,pages:total,saved:response.saved_segments,total:response.total_segments,fallbackCount,fallbackPages:[...fallbackPages]};
 }finally{root.unmount();stage.remove();await source?.close()}
}
