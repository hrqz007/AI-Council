'use client';
import {useRef,useState,useEffect,type ReactNode,type FormEvent} from 'react';
import {X,Search,Plus} from 'lucide-react';
import {STAGES,type Profile} from '@/lib/writing-contracts';
import {api} from '@/lib/forum-client';

export function WritingDialog({title,onClose,onSubmit,busy,children,submit,error,help,warning}:{title:string;onClose:()=>void;onSubmit:(e:FormEvent<HTMLFormElement>)=>void;busy:boolean;children:ReactNode;submit:string;error:string;help?:string;warning?:boolean}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const d=dialog.current!;d.showModal();return()=>d.close()},[]);
 return <dialog className="ms-dialog writing-workspace" ref={dialog} aria-label={title} onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
  <form onSubmit={onSubmit}>
   <header><h2>{title}</h2><button type="button" aria-label="关闭" className="icon-btn" disabled={busy} onClick={onClose}><X size={19}/></button></header>
   <fieldset className="plain-fieldset" disabled={busy}>{children}</fieldset>
   {error&&<div role="alert" className="alert error">{error}</div>}
   <div className="ms-foot"><small>{help}</small><button type="button" disabled={busy} onClick={onClose}>取消</button><button type="submit" disabled={busy} className={warning?'ms-warn':'primary'}>{busy?'正在保存…':submit}</button></div>
  </form>
 </dialog>
}

export function ProfileFields({value,onChange,projects=[],topicId,test=false}:{value:Profile;onChange:(v:Profile)=>void;projects?:any[];topicId?:string;test?:boolean}){
 const [q,setQ]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false),[results,setResults]=useState<any[]|null>(null);
 const [names,setNames]=useState<Record<string,string>>({});
 const set=(p:Partial<Profile>)=>onChange({...value,...p});
 async function search(){
  setLoading(true);setError('');
  try{const r=await api('list_topics',{collection:test?'test':'all',q:q.trim(),limit:30});
   setResults(r.topics.filter((x:any)=>x.id!==topicId&&!!x.is_test===test));
  }catch(e:any){setError(e.message)}finally{setLoading(false)}
 }
 return <>
  <label>英文标题<input maxLength={450} value={value.english_title} onChange={e=>set({english_title:e.target.value})} placeholder="可稍后补充"/></label>
  <div className="ms-pair"><label>目标期刊或会议<input value={value.target} maxLength={240} placeholder="待定" onChange={e=>set({target:e.target.value})}/></label>
   <label>稿件阶段<select value={value.stage} onChange={e=>set({stage:e.target.value as Profile['stage']})}>{STAGES.map(x=><option key={x}>{x}</option>)}</select></label></div>
  <div className="ms-pair"><label>下一步<input value={value.next_step} maxLength={600} placeholder="例如，核对表 2 的对照结果" onChange={e=>set({next_step:e.target.value})}/></label>
   <label>截止日期<input type="date" value={value.deadline} onChange={e=>set({deadline:e.target.value})}/></label></div>
  <div className="ms-projects"><b>关联科研项目与实验</b>
   {value.project_ids.map(id=><div className="ms-flex" key={id}><a href={'/?topic='+id} target="_blank" rel="noreferrer">{names[id]||projects.find(x=>x.id===id)?.title||id}</a><button type="button" aria-label="取消关联" onClick={()=>set({project_ids:value.project_ids.filter(x=>x!==id)})}><X size={15}/></button></div>)}
   <div className="ms-flex"><input aria-label="搜索关联主题" placeholder="输入原帖标题或关键词" value={q} maxLength={160} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();search()}}} onChange={e=>setQ(e.target.value)}/><button type="button" disabled={loading} onClick={search}><Search size={16}/>查找主题</button></div>
   {error&&<p role="alert">{error}</p>}
   {results&&<div className="ms-project-results">{results.length===0&&<p>未找到可关联的主题。</p>}{results.map(t=><button type="button" key={t.id} disabled={value.project_ids.includes(t.id)||value.project_ids.length>=8} onClick={()=>{set({project_ids:[...value.project_ids,t.id]});setNames({...names,[t.id]:t.title});setResults(null);setQ('')}}><Plus size={15}/>{t.title}</button>)}</div>}
  </div>
 </>
}
export function Deadline({day}:{day:string}){
 if(!day)return null;
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 return <span className={today>=day?'ms-due':''}>{today>day?'已过期':today===day?'今天截止':'截止'} {day}</span>
}
