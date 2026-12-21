import {FILE_MAX_BYTES} from './file-transfer-capabilities';
// Reader and export use the same private route, checksum and PDF.js options.
export async function openVerifiedPdf(file:any,signal:AbortSignal){
 signal.throwIfAborted();
 if(!Number.isInteger(file.size_bytes)||file.size_bytes<1||file.size_bytes>FILE_MAX_BYTES)throw Error('原貌 PDF 最大 100 MB（100,000,000 字节）。');
 const r=await fetch('/api/files/'+encodeURIComponent(file.id),{credentials:'same-origin',cache:'no-store',redirect:'error',signal});
 if(!r.ok||!r.body)throw Error('PDF 下载失败，HTTP '+r.status);
 const reader=r.body.getReader(),bytes=new Uint8Array(file.size_bytes);let count=0;
 try{for(;;){const p=await reader.read();if(p.done)break;if(count+p.value.length>file.size_bytes){await reader.cancel();throw Error('原 PDF 超出登记大小，已停止读取')}bytes.set(p.value,count);count+=p.value.length}}finally{reader.releaseLock()}
 if(count!==file.size_bytes)throw Error('原 PDF 大小不一致，已停止读取');
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(n=>n.toString(16).padStart(2,'0')).join('');
 if(sha!==file.sha256)throw Error('原 PDF SHA256 不一致，已停止读取');signal.throwIfAborted();
 const lib=await import('pdfjs-dist');signal.throwIfAborted();lib.GlobalWorkerOptions.workerSrc='/pdfjs/pdf.worker.min.mjs';
 const task=lib.getDocument({data:bytes,enableXfa:false,stopAtErrors:true,cMapUrl:'/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdfjs/standard_fonts/',wasmUrl:'/pdfjs/wasm/',useWorkerFetch:false});
 let closed=false;const close=async()=>{if(closed)return;closed=true;signal.removeEventListener('abort',cancel);await task.destroy()},cancel=()=>{void close()};
 signal.addEventListener('abort',cancel,{once:true});
 try{const pdf=await task.promise;signal.throwIfAborted();return {pdf,close}}catch(e){await close();throw e}
}
