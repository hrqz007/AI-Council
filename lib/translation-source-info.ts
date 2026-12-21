import {fail,ForumError,type Actor,type Runtime} from './forum';
import {getPaper} from './papers';
import {getAttachment} from './attachments';
import {openTranslationPdf} from './translation-pdf-input';
import {FILE_MAX_BYTES} from './file-transfer-capabilities';

// The picker needs only accessible PDF metadata and optionally a page count.
// Do not load reading documents, delivery checks or unrelated discussion data.
export async function translationSourceInfo(e:Runtime,a:Actor,p:{paper_id:string;file_id?:string;include_pages:boolean}){
 const paper=await getPaper(e,a,p.paper_id);
 const files=(await e.DB.prepare(`SELECT id,filename,display_name,mime_type,state,size_bytes,sha256
  FROM attachments f WHERE f.topic_id=? AND f.state='READY' AND f.deleted_at IS NULL
  AND f.mime_type='application/pdf' AND (f.reply_id IS NULL OR EXISTS
   (SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.topic_id=f.topic_id AND r.deleted_at IS NULL))
  ORDER BY (f.id=?) DESC,f.created_at DESC,f.id LIMIT 101`).bind(paper.thread_id,paper.primary_pdf_id??'').all<any>()).results;
 const file=p.file_id?await getAttachment(e,a,p.file_id):files.find(f=>f.id===paper.primary_pdf_id)||(files.length===1?files[0]:null);
 if(!file){if(!files.length)fail(400,'SOURCE_PDF_MISSING','尚无已保存的 PDF，请先上传原文。');fail(400,'SOURCE_PDF_AMBIGUOUS','存在多个 PDF，请先在论文档案指定主 PDF。')}
 if(file.topic_id&&file.topic_id!==paper.thread_id||file.state!=='READY'||file.mime_type!=='application/pdf')fail(400,'PAPER_FILE_MISMATCH','请选择当前论文可访问的 PDF。');
 if(file.size_bytes>FILE_MAX_BYTES)fail(413,'TRANSLATION_PDF_TOO_LARGE','原 PDF 超过 100 MB，请选择较小的文件。');
 let pages:number|undefined;
 if(p.include_pages){let pdf:any;try{pdf=await openTranslationPdf(e,a,file.id);pages=pdf.numPages}
  catch(error){if(error instanceof ForumError)throw error;fail(422,'PDF_SOURCE_FAILED','无法读取 PDF 页数，请核对原文文件。')}
  finally{if(pdf)await pdf.destroy()}}
 const fields=(f:any)=>({id:f.id,filename:f.filename,display_name:f.display_name,mime_type:f.mime_type,state:f.state,size_bytes:f.size_bytes,sha256:f.sha256});
 return {ok:true,paper:{id:paper.id,metadata:JSON.parse(paper.metadata),primary_pdf_id:paper.primary_pdf_id},
  file:fields(file),files:files.slice(0,100).map(fields),pages,api_calls:0};
}
