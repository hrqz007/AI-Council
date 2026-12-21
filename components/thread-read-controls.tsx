'use client';
import {useState} from 'react';
import {api} from '@/lib/forum-client';
export default function ThreadReadControls({topicId,state,onLocate,onMarked}:{topicId:string;state:any;onLocate:(id:string)=>void;onMarked:()=>void|Promise<void>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 if(!state)return null;
 return <div className="thread-tools">{state.first_unread_reply_id&&<button disabled={busy} onClick={()=>onLocate(state.first_unread_reply_id)}>跳到首条未读</button>}{state.has_unread?<button disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await api('mark_topic_read',{topic_id:topicId,through_sequence:state.latest_sequence});await onMarked()}catch(e:any){setError(e.message)}finally{setBusy(false)}}}>本主题标为已读</button>:<small className="muted">已读到本次加载的最新记录</small>}{error&&<p className="alert error" role="alert">{error}</p>}</div>;
}
