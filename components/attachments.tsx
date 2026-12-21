'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Download,Paperclip,Upload,ImagePlus} from 'lucide-react';
import {api,date} from '@/lib/forum-client';
import {ATTACHMENT_ACCEPT} from '../lib/attachment-formats';
import AttachmentEditor from './attachment-editor';
import {RevisionHistory} from './content-editor';
import {DeleteAction} from './admin-action';
import ForumImage from './forum-image';
export const fileSize=(n:number)=>n>=1000000?(n/1000000).toFixed(2)+' MB':n>=1000?(n/1000).toFixed(1)+' KB':n+' B';
export type QueuedFile={file:File;requestId:string;id?:string;sha?:string;done?:boolean;progress:number;message:string};
export function useUploadQueue(){
 const items=useRef<QueuedFile[]>([]),[,paint]=useState(0);function refresh(){paint(n=>n+1)}
 function select(files:FileList|null){if(!files)return;for(const file of Array.from(files))items.current.push({file,requestId:crypto.randomUUID(),progress:0,message:file.size>100000000?'超过 100 MB 上限':'等待上传'});refresh()}
 async function upload(topicId:string,replyId?:string){for(const item of items.current){if(item.done)continue;try{
  if(item.file.size>100000000)throw new Error('单文件最大 100 MB');if(!item.file.size)throw new Error('空文件不能上传');
  item.message='计算完整文件 SHA256…';refresh();if(!item.sha){const result=await crypto.subtle.digest('SHA-256',await item.file.arrayBuffer());item.sha=Array.from(new Uint8Array(result)).map(x=>x.toString(16).padStart(2,'0')).join('')}
  const created=await api('upload_attachment',{topic_id:topicId,...(replyId?{reply_id:replyId}:{}),filename:item.file.name,size_bytes:item.file.size,sha256:item.sha,request_id:item.requestId});item.id=created.attachment_id;
  if(created.attachment?.state!=='READY'){
   const chunk=created.chunk_bytes;for(let offset=0,part=1;offset<item.file.size;offset+=chunk,part++){
    item.message='正在上传…';refresh();await new Promise<void>((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('PUT',created.upload_path+'?part='+part);xhr.withCredentials=true;xhr.setRequestHeader('Content-Type','application/octet-stream');xhr.upload.onprogress=e=>{item.progress=Math.min(95,Math.floor((offset+e.loaded)/item.file.size*95));refresh()};xhr.onload=()=>{try{const r=JSON.parse(xhr.responseText);if(xhr.status>=200&&xhr.status<300&&r.ok)resolve();else reject(new Error(r.error?.message||'分块上传失败'))}catch{reject(new Error('上传响应异常，请确认登录状态'))}};xhr.onerror=()=>reject(new Error('网络中断，可重试已选文件'));xhr.ontimeout=()=>reject(new Error('上传超时，可重试'));xhr.timeout=120000;xhr.send(item.file.slice(offset,offset+chunk))});
   }
   item.message='服务器正在验证完整性…';item.progress=96;refresh();const saved=await api('complete_upload',{attachment_id:item.id});if(saved.attachment.sha256!==item.sha)throw new Error('服务端校验值与本地文件不一致');
  }
  item.done=true;item.progress=100;item.message='已保存 · SHA256 一致';refresh();
 }catch(e:any){item.message='失败：'+e.message;refresh();throw e}}}
 function clear(){items.current=[];refresh()}
 function remove(index:number){items.current.splice(index,1);refresh()}
 return {items:items.current,select,upload,clear,remove};
}
function LocalImagePreview({file}:{file:File}){
 const [src,setSrc]=useState('');
 useEffect(()=>{if(!/\.(png|jpe?g)$/i.test(file.name)||file.size>100000000)return;const url=URL.createObjectURL(file);setSrc(url);return ()=>URL.revokeObjectURL(url)},[file]);
 return src?<img className="upload-image-preview" src={src} alt={'待上传：'+file.name}/>:null;
}
export function UploadPicker({queue,disabled=false}:{queue:ReturnType<typeof useUploadQueue>;disabled?:boolean}){return <div className="upload-picker"><div className="upload-picker-actions"><label className="file-label"><ImagePlus size={16}/>选择图片<input aria-label="选择图片" type="file" multiple disabled={disabled} accept=".png,.jpg,.jpeg,image/png,image/jpeg" onChange={e=>{queue.select(e.target.files);e.target.value=''}}/></label><label className="file-label"><Upload size={16}/>选择附件（可多选）<input aria-label="选择附件" type="file" multiple disabled={disabled} accept={ATTACHMENT_ACCEPT} onChange={e=>{queue.select(e.target.files);e.target.value=''}}/></label></div><small>PNG / JPG 图片保存后直接显示在所属正文或回复下方，点击可放大。单文件上限 100 MB；选择后随主题或回复保存。</small>{queue.items.map((x,i)=><div className="upload-item" key={x.requestId}><LocalImagePreview file={x.file}/><b>{x.file.name}</b><span>{fileSize(x.file.size)} · {x.message}</span><progress max="100" value={x.progress}/>{!disabled&&!x.done&&<button type="button" onClick={()=>queue.remove(i)}>移除</button>}</div>)}</div>}
function FileCard({f,onChanged}:{f:any;onChanged?:()=>void|Promise<void>}){
 const [editing,setEditing]=useState(false),[copyMessage,setCopyMessage]=useState(''),[showCode,setShowCode]=useState(false);
 const preview=['application/pdf','image/png','image/jpeg'].includes(f.mime_type);
 const image=['image/png','image/jpeg'].includes(f.mime_type),imageUrl='/api/files/'+f.id+'?preview=1';
 const imageCode='!['+String(f.description||f.display_name||f.filename).replace(/[\[\]\\\r\n]/g,' ').slice(0,200)+']('+imageUrl+')';
 return <article className={'file-card'+(f.replaced_by_id?' historical-file':'')} data-file-id={f.id}>
  <div className="file-card-heading"><Paperclip size={17} aria-hidden="true"/><b>{!!f.is_important&&'★ '}{f.display_name||f.filename}</b><div className="file-card-actions">{preview&&<a href={'/api/files/'+f.id+'?preview=1'} target="_blank" rel="noopener noreferrer">预览</a>}<a href={'/api/files/'+f.id} download><Download size={15}/>下载</a></div></div>
  <small className="file-card-meta">{fileSize(f.size_bytes)} · {date(f.created_at)}{f.replaced_by_id?' · 历史版本':''}</small>
  {image?<><ForumImage src={imageUrl} alt={f.display_name||f.filename} caption={f.description||f.display_name||f.filename}/><div className="image-copy-tools"><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(imageCode);setCopyMessage('已复制，可粘贴到正文需要的位置');setShowCode(false)}catch{setCopyMessage('请选择并复制下方插图代码');setShowCode(true)}}}>复制正文插图</button>{copyMessage&&<span role="status">{copyMessage}</span>}{showCode&&<textarea aria-label="正文插图代码" readOnly value={imageCode} onFocus={e=>e.target.select()}/>}</div></>:f.description&&<p className="file-description">{f.description}</p>}
  <details className="file-details"><summary>文件详情{onChanged?'与管理':''}</summary><small>原文件：{f.filename} · {f.mime_type}</small><small>上传身份：{f.authenticated_uploader||f.uploader_id}</small><code>{f.id}</code><code>SHA256 {f.sha256}</code>{f.replaced_by_id?<small>已保留旧文件，新版本：{f.replaced_by_id}</small>:<small>已持久保存</small>}{f.replaces_id&&<small>前一版本：{f.replaces_id}</small>}{f.reply_id&&<a href={'/?topic='+f.topic_id+'&reply='+f.reply_id}>定位所属留言</a>}
   {onChanged&&<button type="button" onClick={()=>setEditing(!editing)}>调整归属 / 整理文件</button>}{editing&&onChanged&&<AttachmentEditor file={f} onSaved={onChanged} onCancel={()=>setEditing(false)}/>}
   <RevisionHistory kind="attachment" id={f.id} key={f.metadata_revision}/>{onChanged&&<DeleteAction kind="attachment" id={f.id} onSaved={onChanged}/>}
  </details>
 </article>
}
export function FileRows({files,onChanged}:{files:any[];onChanged?:()=>void|Promise<void>}){return <div className="file-list">{files.map(f=><FileCard key={f.id} f={f} onChanged={onChanged}/>)}</div>}
export type AttachmentPage={total:number;next_offset:number|null};
export function ReplyAttachments({topicId,replyId,files,page,onChanged,allowUpload=false}:{topicId:string;replyId:string;files:any[];page?:AttachmentPage;onChanged?:()=>void|Promise<void>;allowUpload?:boolean}){
 const [shown,setShown]=useState(files),[next,setNext]=useState(page?.next_offset??null),[total,setTotal]=useState(page?.total??files.length),[busy,setBusy]=useState(false),[error,setError]=useState('');const seq=useRef(0),queue=useUploadQueue();
 const version=files.map(f=>f.id+':'+f.metadata_revision+':'+(f.replaced_by_id||'')).join(',')+':'+page?.total+':'+page?.next_offset;
 useEffect(()=>{seq.current++;setShown(files);setNext(page?.next_offset??null);setTotal(page?.total??files.length);setError('');setBusy(false);return ()=>{seq.current++}},[topicId,replyId,version]);
 async function more(){if(busy||next===null)return;const ticket=++seq.current;setBusy(true);setError('');try{const r=await api('list_attachments',{topic_id:topicId,reply_id:replyId,offset:next,limit:30});if(ticket!==seq.current)return;setShown(old=>{const ids=new Set(old.map(f=>f.id));return [...old,...r.attachments.filter((f:any)=>!ids.has(f.id))]});setTotal(r.total);setNext(r.next_offset)}catch(e:any){if(ticket===seq.current)setError(e.message)}finally{if(ticket===seq.current)setBusy(false)}}
 async function changed(){await onChanged?.();const ticket=++seq.current;try{const r=await api('list_attachments',{topic_id:topicId,reply_id:replyId,limit:Math.min(100,Math.max(6,shown.length)),offset:0});if(ticket!==seq.current)return;setShown(r.attachments);setTotal(r.total);setNext(r.next_offset)}catch(e:any){if(ticket===seq.current)setError(e.message)}}
 if(!total&&!shown.length&&!allowUpload)return null;
 return <section className="post-attachments" aria-label="本条留言的附件">{total>0&&<div className="post-attachment-heading"><Paperclip size={14}/>本条留言的附件 <span>{total}</span></div>}<FileRows files={shown} onChanged={onChanged?changed:undefined}/>{error&&<p className="alert error" role="alert">{error}</p>}{next!==null&&<button type="button" className="file-load-more" disabled={busy} onClick={more}>{busy?'正在读取…':`展开更多附件（已显示 ${shown.length} / ${total}）`}</button>}{allowUpload&&<details className="reply-file-upload"><summary>给这条留言补充附件</summary><UploadPicker queue={queue} disabled={busy}/><button type="button" disabled={busy||!queue.items.length} onClick={async()=>{setBusy(true);setError('');try{await queue.upload(topicId,replyId);queue.clear();await changed()}catch(e:any){setError(e.message+'；已保存文件保留，可重试未完成文件。')}finally{setBusy(false)}}}>{busy?'上传及验证中…':'上传到这条留言'}</button></details>}</section>
}
export default function AttachmentPanel({topicId,refreshKey=0,closed=false,onChanged,title='主题正文附件',allowUpload=true}:{topicId:string;refreshKey?:unknown;closed?:boolean;onChanged?:()=>void|Promise<void>;title?:string;allowUpload?:boolean}){
 const queue=useUploadQueue(),[data,setData]=useState<any>(null),[includeHistory,setIncludeHistory]=useState(false),[offset,setOffset]=useState(0),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[err,setErr]=useState('');const seq=useRef(0);
 const load=useCallback(async()=>{const ticket=++seq.current;setLoading(true);setErr('');try{const r=await api('list_attachments',{topic_id:topicId,placement:'topic',limit:30,offset,current_only:!includeHistory});if(ticket===seq.current){if(offset>0&&offset>=r.total){setOffset(Math.max(0,Math.floor((r.total-1)/30)*30));return}setData(r)}}catch(e:any){if(ticket===seq.current)setErr(e.message)}finally{if(ticket===seq.current)setLoading(false)}},[topicId,offset,includeHistory]);
 useEffect(()=>{setData(null);load();return ()=>{seq.current++}},[load,refreshKey]);
 async function changed(){await load();await onChanged?.()}
 return <section className="attachments-section topic-attachments" aria-label={title}><div className="section-heading"><h2><Paperclip size={15}/>{title} <small>{data?.total??0}</small></h2><label className="attachment-version-filter"><span>文件版本</span><select value={includeHistory?'all':'current'} onChange={e=>{setIncludeHistory(e.target.value==='all');setOffset(0)}}><option value="current">当前版本</option><option value="all">含历史版本</option></select></label></div>
  {err&&<div className="alert error" role="alert">{err}<button type="button" onClick={load}>重试</button></div>}{loading&&!data?<p className="muted">正在读取附件…</p>:data?.attachments.length?<FileRows files={data.attachments} onChanged={topicId==='topic_council_protocol'?undefined:changed}/>:data?<p className="muted">正文暂无附件。留言的附件显示在各自正文下方。</p>:null}{data&&data.total>30&&<div className="pagination"><button type="button" disabled={loading||!offset} onClick={()=>setOffset(Math.max(0,offset-30))}>上一页</button><span>{offset+1}–{offset+data.attachments.length} / {data.total}</span><button type="button" disabled={loading||data.next_offset===null} onClick={()=>setOffset(data.next_offset)}>下一页</button></div>}
  {!closed&&allowUpload&&<details className="topic-file-upload"><summary>给正文补充附件</summary><p className="muted">给某条留言添加文件，请在该留言下操作或随新回复上传。</p><UploadPicker queue={queue} disabled={busy}/><button type="button" className="primary" disabled={busy||!queue.items.length} onClick={async()=>{setBusy(true);setErr('');try{await queue.upload(topicId);queue.clear();await changed()}catch(e:any){setErr(e.message+'；成功文件已保留，可重试未完成文件')}finally{setBusy(false)}}}>{busy?'上传及验证中…':'上传到正文'}</button></details>}
 </section>
}
