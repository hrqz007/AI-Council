'use client';
import {useEffect,useRef,useState} from 'react';
import {api} from '@/lib/forum-client';

type ImageFile={id:string;filename:string;display_name?:string;mime_type:string};
export default function ImageInsertPicker({topicId,replyId,disabled=false,onInsert,onClose}:{topicId:string;replyId?:string;disabled?:boolean;onInsert:(file:ImageFile,caption:string)=>void;onClose:()=>void}){
 const [files,setFiles]=useState<ImageFile[]>([]),[selected,setSelected]=useState<ImageFile|null>(null),[caption,setCaption]=useState(''),[next,setNext]=useState<number|null>(null),[scanned,setScanned]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const sequence=useRef(0);
 async function load(offset=0){const ticket=++sequence.current;setBusy(true);setError('');try{
  const result=await api('list_attachments',{topic_id:topicId,...(replyId?{reply_id:replyId}:{}),current_only:true,limit:60,offset});
  if(ticket!==sequence.current)return;
  const images=(result.attachments||[]).filter((file:ImageFile)=>['image/png','image/jpeg'].includes(file.mime_type)&&/^file_[a-z0-9-]+$/.test(file.id));
  setFiles(previous=>offset===0?images:[...previous,...images.filter((file:ImageFile)=>!previous.some(old=>old.id===file.id))]);
  setScanned(offset+(result.attachments||[]).length);setNext(result.next_offset);
 }catch(e:any){if(ticket===sequence.current)setError(e.message||'图片列表读取失败，请重试')}finally{if(ticket===sequence.current)setBusy(false)}}
 useEffect(()=>{setFiles([]);setSelected(null);setCaption('');setNext(null);setScanned(0);void load();return()=>{sequence.current++}},[topicId,replyId]);
 return <section className="image-insert-picker" aria-label="选择正文图片">
  <div className="image-picker-heading"><strong>选择已上传的图片</strong><button type="button" onClick={onClose}>收起</button></div>
  <p className="image-picker-help">{replyId?'本条回复':'本主题'}的 PNG / JPG 图片可插入文字之间。新图片也可随正文上传，保存后直接显示为图片附件。</p>
  {error&&<p className="alert error" role="alert">{error}<button type="button" disabled={busy||disabled} onClick={()=>load(scanned?next??0:0)}>重新读取</button></p>}
  {!busy&&!files.length&&!error&&<p className="muted">{next===null?'这里还没有已上传的图片。':'已读取的附件中暂无图片，可继续读取更多附件。'}</p>}
  <div className="image-picker-grid">{files.map(file=><button type="button" className="image-picker-option" key={file.id} disabled={disabled} aria-pressed={selected?.id===file.id} onClick={()=>{setSelected(file);setCaption((file.display_name||file.filename).replace(/\.[^.]+$/,''))}}><img src={'/api/files/'+file.id+'?preview=1'} alt={file.display_name||file.filename} loading="lazy" decoding="async" referrerPolicy="no-referrer"/><span>{file.display_name||file.filename}</span></button>)}</div>
  {busy&&<p role="status">正在读取图片…</p>}{next!==null&&<button type="button" disabled={busy||disabled} onClick={()=>load(next)}>读取更多附件中的图片</button>}
  {selected&&<><label className="image-picker-caption">图片说明<input value={caption} maxLength={200} disabled={disabled} onChange={e=>setCaption(e.target.value)} placeholder="例如：图 1：记忆系统的工作流程"/></label><button type="button" className="primary" disabled={disabled} onClick={()=>onInsert(selected,caption)}>插入到正文光标处</button></>}
 </section>
}
