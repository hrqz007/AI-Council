'use client';
import {useEffect,useRef,useState,type MutableRefObject} from 'react';
export function useReplyDraft(topicId:string,body:string,quote:any,setBody:(s:string)=>void,setQuote:(q:any)=>void,requestId:MutableRefObject<string>){
 const [ready,setReady]=useState(false),[status,setStatus]=useState(''),restored=useRef('');
 useEffect(()=>{if(restored.current===topicId)return;restored.current=topicId;try{const stored=JSON.parse(localStorage.getItem('owner.reply-draft.'+topicId)||'null');if(stored?.body){setBody(stored.body);setQuote(stored.quote);requestId.current=stored.request_id||'';setStatus('已恢复本机回复草稿')}}catch{setStatus('本机草稿不可用，请在离开前复制正文')}setReady(true)},[topicId]);
 useEffect(()=>{if(!ready)return;try{if(body.trim()){requestId.current||=crypto.randomUUID();localStorage.setItem('owner.reply-draft.'+topicId,JSON.stringify({body,quote:typeof quote==='object'&&quote?{id:quote.id,attribution:quote.attribution,body:String(quote.body||'').slice(0,180)}:quote,request_id:requestId.current}));setStatus('回复正文已自动保存到本机')}else{localStorage.removeItem('owner.reply-draft.'+topicId);setStatus('回复正文会自动保存到本机')}}catch{setStatus('本机草稿保存失败，请复制正文留存')}},[ready,body,quote,topicId]);return status;
}
