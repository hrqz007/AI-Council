import {FILE_MAX_BYTES} from './file-transfer-capabilities';

export const TRANSLATION_SELECTION_LIMITS={papers:20,pages:200};
type Call=(name:string,args:any)=>Promise<any>;

async function sourceInfo(call:Call,args:any){
 // This endpoint is read-only: retry a known transient database failure once.
 for(let attempt=0;;attempt++)try{return await call('openai_translation_source_info',args)}catch(error:any){
  if(attempt||error.code!=='DATABASE_BUSY')throw error;
  await new Promise(resolve=>setTimeout(resolve,400));
 }
}

export function translationSelectionError(error:any){
 return (error.message||'读取原文失败，请重试。')+(error.incident?'（错误编号：'+error.incident+'）':'');
}

// Read saved source metadata and, for whole papers, the PDF page count. These
// operations never create a translation task or call a model.
export async function loadTranslationSelection(p:any,call:Call,whole=false,files?:any[]){
 const full=files?{paper:p,files}:await sourceInfo(call,{paper_id:p.id,include_pages:whole});
 const pdfs=full.files.filter((f:any)=>f.state==='READY'&&f.mime_type==='application/pdf');
 if(!pdfs.length)throw Error('尚无已保存的 PDF，请先上传原文。');
 const file=full.file||pdfs.find((f:any)=>f.id===full.paper.primary_pdf_id)||(pdfs.length===1?pdfs[0]:null);
 if(!file)throw Error('存在多个 PDF，请先在论文档案指定主 PDF。');
 if(file.size_bytes>FILE_MAX_BYTES)throw Error('原 PDF 超过 100 MB，请选择较小的文件。');
 const result={paper_id:p.id,title:full.paper.metadata?.title_zh||full.paper.metadata?.title||p.title||p.id,
  file_id:file.id,sha256:file.sha256,size_bytes:file.size_bytes,pdfs,from:1,to:1,block_text:''};
 return whole?{...result,...(files?await wholeTranslationRange(result,call):wholeRange(full.pages))}:result;
}

export async function wholeTranslationRange(s:any,call:Call){
 const info=await sourceInfo(call,{paper_id:s.paper_id,file_id:s.file_id,include_pages:true});
 if(info.file.sha256!==s.sha256)throw Error('原 PDF 版本已变化，请移除后重新加入。');
 return wholeRange(info.pages);
}

function wholeRange(pages:number){
 if(!Number.isInteger(pages)||pages<1)throw Error('未取得有效页数，请核对原 PDF。');
 if(pages>TRANSLATION_SELECTION_LIMITS.pages)throw Error('原 PDF 超过 200 页，请取消“加入时选择全文”并分段选择。');
 return {from:1,to:pages,block_text:'',source_blocks:undefined};
}

export function partitionTranslationSelection(existing:any[],candidates:any[]){
 const added:any[]=[],deferred:any[]=[];
 let pages=existing.reduce((n,s)=>n+Number(s.to)-Number(s.from)+1,0);
 for(const s of candidates){const count=Number(s.to)-Number(s.from)+1;
  if(existing.length+added.length>=TRANSLATION_SELECTION_LIMITS.papers||pages+count>TRANSLATION_SELECTION_LIMITS.pages)deferred.push(s);
  else{added.push(s);pages+=count}
 }
 return {added,deferred,pages};
}

export function translationSelectionIssue(selection:any[]){
 if(!selection.length)return '请先选择要翻译的论文。';
 if(selection.length>TRANSLATION_SELECTION_LIMITS.papers)return '每批最多 20 篇，请分批选择。';
 if(new Set(selection.map(s=>s.paper_id)).size!==selection.length)return '同一批不能重复选择同一篇论文。';
 let pages=0;
 for(const s of selection){
  const from=Number(s.from),to=Number(s.to);
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<from||to>200)return '请填写有效的起止页码（1–200，结束页不早于起始页）。';
  if(s.size_bytes>FILE_MAX_BYTES)return '所选 PDF 超过 100 MB，请更换文件。';
  pages+=to-from+1;
 }
 return pages>TRANSLATION_SELECTION_LIMITS.pages?'所选范围合计 '+pages+' 页，超过每批 200 页；请缩小范围或分批处理。':'';
}
