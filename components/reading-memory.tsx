'use client';
import {useEffect,useRef,useState} from 'react';
type Position={reply:string;offset:number;at:number};
export default function ReadingMemory({topicId,ready,onLocate}:{topicId:string;ready:boolean;onLocate:(id:string)=>Promise<any>}){
 const [notice,setNotice]=useState(''),attempted=useRef(false),restoring=useRef(false),locate=useRef(onLocate);locate.current=onLocate;
 useEffect(()=>{if(!ready||attempted.current)return;attempted.current=true;const params=new URLSearchParams(location.search);if(params.get('reply')||params.get('section')||location.hash)return;
  let saved:Position|null=null;try{saved=JSON.parse(localStorage.getItem('owner.read-position.'+topicId)||'null')}catch{}if(!saved?.reply)return;restoring.current=true;let cancelled=false;
  (async()=>{try{if(!document.getElementById(saved!.reply))await locate.current(saved!.reply);requestAnimationFrame(()=>requestAnimationFrame(()=>{if(cancelled)return;const el=document.getElementById(saved!.reply);if(el){window.scrollBy({top:el.getBoundingClientRect().top-saved!.offset,behavior:'instant'});setNotice('已回到上次阅读的留言位置')}else{try{localStorage.removeItem('owner.read-position.'+topicId)}catch{}setNotice('上次阅读的留言已不可见，保留当前页面')}restoring.current=false}))}catch{restoring.current=false;setNotice('上次阅读位置暂不可用，可使用未读或最新回复定位')}})();return()=>{cancelled=true;restoring.current=false};
 },[ready,topicId]);
 useEffect(()=>{if(!ready)return;let timer:ReturnType<typeof setTimeout>|undefined;
  const save=()=>{if(restoring.current)return;const nodes=Array.from(document.querySelectorAll<HTMLElement>('[data-reading-topic]')).filter(el=>el.dataset.readingTopic===topicId),visible=nodes.map(el=>({el,rect:el.getBoundingClientRect()})).filter(x=>x.rect.bottom>0&&x.rect.top<innerHeight);visible.sort((a,b)=>Math.abs(a.rect.top)-Math.abs(b.rect.top));if(!visible.length)return;try{localStorage.setItem('owner.read-position.'+topicId,JSON.stringify({reply:visible[0].el.id,offset:Math.min(innerHeight-40,Math.max(-5000,visible[0].rect.top)),at:Date.now()}))}catch{}};
  const scroll=()=>{clearTimeout(timer);timer=setTimeout(save,180)};addEventListener('scroll',scroll,{passive:true});addEventListener('pagehide',save);return()=>{clearTimeout(timer);save();removeEventListener('scroll',scroll);removeEventListener('pagehide',save)};
 },[ready,topicId]);
 return notice?<p className="reading-memory" role="status">{notice} · 位置保存在本机 <button onClick={()=>{try{localStorage.removeItem('owner.read-position.'+topicId)}catch{}setNotice('已清除保存的位置')}}>清除位置</button></p>:null;
}
