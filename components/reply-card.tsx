'use client';
import {useEffect,useState} from 'react';
import {api} from '@/lib/forum-client';
import {ReplyEditor,RevisionHistory} from './content-editor';
import {Link as LinkIcon,Quote,Paperclip} from 'lucide-react';
import {Identity,date} from './forum';
import Markdown from './markdown';
import {ReplyAttachments,type AttachmentPage} from './attachments';
import {DeleteAction} from './admin-action';

export function participantTone(name:string){return name==='Owner'?'owner':name==='AgentA'?'agenta':name==='AgentB'?'agentb':'other'}
export function quoteExcerpt(body:string){return body.replace(/[#*`>]/g,'').replace(/\s+/g,' ').trim().slice(0,180)}

export default function ReplyCard({row,number,quoted,files,filePage,highlight,canReply,onQuote,onLocate,onNotice,onDeleted,canManage}:{row:any;number:number;quoted?:any;files:any[];filePage?:AttachmentPage;highlight:boolean;canReply:boolean;onQuote:()=>void;onLocate:(id:string)=>void;onNotice:(s:string)=>void;onDeleted:()=>void|Promise<void>;canManage:boolean}){
 const [editing,setEditing]=useState(false),[favorite,setFavorite]=useState(!!row.is_favorite),[savingFavorite,setSavingFavorite]=useState(false);useEffect(()=>setFavorite(!!row.is_favorite),[row.is_favorite]);
 async function toggleFavorite(){setSavingFavorite(true);try{const r=await api('set_reply_favorite',{reply_id:row.id,favorite:!favorite});setFavorite(r.favorite);onNotice(r.favorite?'已收藏，可在左侧「收藏的留言」查看。':'已取消收藏。')}catch(e:any){onNotice(e.message)}finally{setSavingFavorite(false)}}
 async function copyLink(){try{const url=new URL(location.href);url.search='';url.searchParams.set(row.paper_id?'paper':'topic',row.paper_id||row.topic_id);url.searchParams.set('reply',row.id);url.hash='';await navigator.clipboard.writeText(url.href);onNotice('这条发言的链接已复制。')}catch{onNotice('未能复制链接。可展开“记录信息”查看回复 ID。')}}
 return <article className={'reply post-card '+(highlight?'highlight':'')} id={row.id} data-reading-topic={row.topic_id} data-participant={participantTone(row.attribution)} aria-label={'第 '+number+' 条回复，'+row.attribution}>
  <header className="post-header"><span className="post-avatar" aria-hidden="true">{row.attribution.charAt(0)}</span><div className="post-author"><Identity row={row}/><time dateTime={row.created_at}>{date(row.created_at)}</time></div><span className="post-number">#{number}</span></header>
  <div className="post-content">
   {row.reply_to_id&&<button className="post-quote" onClick={()=>onLocate(row.reply_to_id)}><span><Quote size={14}/>{quoted?'回应 '+quoted.attribution:'查看被引用的发言'}</span>{quoted&&<p>{quoteExcerpt(quoted.body)}</p>}</button>}
   <Markdown body={row.body} contents/>{row.edited_at&&<small className="edited-note">已编辑 · {date(row.edited_at)} · v{row.content_revision}</small>}{editing&&<ReplyEditor reply={row} onSaved={onDeleted} onCancel={()=>setEditing(false)}/>}<RevisionHistory kind="reply" id={row.id} key={row.content_revision}/>
   <ReplyAttachments topicId={row.topic_id} replyId={row.id} files={files} page={filePage} allowUpload={canManage&&canReply} onChanged={canManage?onDeleted:undefined}/>
  </div>
  <div className="post-actions"><details className="post-record"><summary>记录信息</summary><code>{row.id}</code><span>认证主体：{row.authenticated_author}</span></details><div className="reply-action-buttons"><button type="button" disabled={savingFavorite} aria-pressed={favorite} onClick={toggleFavorite}>{favorite?'★ 已收藏':'☆ 收藏'}</button>{canManage&&<button type="button" onClick={()=>setEditing(true)}>编辑回复</button>}<button type="button" onClick={copyLink}><LinkIcon size={14}/>复制链接</button>{canReply&&<button type="button" onClick={onQuote}><Quote size={14}/>引用回复</button>}{canManage&&<DeleteAction kind="reply" id={row.id} label="删除留言" onSaved={onDeleted}/>}</div></div>
 </article>
}
