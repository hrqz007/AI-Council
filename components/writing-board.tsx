'use client';
import {useState,useEffect,useRef,type FormEvent} from 'react';
import {FilePlus2,MessageSquarePlus,NotebookPen,FileText,RefreshCw,Search,MessageCircle,MessagesSquare,ChevronRight} from 'lucide-react';
import {api,date} from '@/lib/forum-client';
import {STATE_LABELS} from '@/lib/contracts';
import {WRITING_TAGS,STAGES,profileSchema} from '@/lib/writing-contracts';
import {WritingDialog,ProfileFields,Deadline} from './writing-common';

const params=()=>new URLSearchParams(location.search);

function NewManuscript({participants,onSaved,onClose}:{participants:string[];onSaved:(id:string)=>void;onClose:()=>void}){
 const [title,setTitle]=useState(''),[body,setBody]=useState(''),[assignee,setAssignee]=useState('Owner'),[profile,setProfile]=useState(()=>profileSchema.parse({}));
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const prev=useRef({key:'',id:''});
 async function submit(e:FormEvent){
  e.preventDefault();setBusy(true);setError('');
  try{
   const fields={category_id:'writing',title,body:body.trim()||'讨论这篇稿件的写作、修改与投稿。',manuscript:profile,assignee};
   if(prev.current.key!==JSON.stringify(fields))prev.current={key:JSON.stringify(fields),id:crypto.randomUUID()};
   const result=await api('create_topic',{...fields,request_id:prev.current.id});
   if(!result.manuscript)throw Error('尚未确认稿件资料，请重新读取。');
   onSaved(result.topic_id);
  }catch(e:any){setError(e.message)}finally{setBusy(false)}
 }
 return <WritingDialog title="新建稿件" onSubmit={submit} onClose={onClose} submit="建立稿件" busy={busy} error={error} help="建好后可上传文件或在线写第一版。">
  <label>稿件标题 <small>必填，可先用暂定题目</small><input required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)} placeholder="中文或英文题目"/></label>
  <ProfileFields value={profile} onChange={setProfile}/>
  <label>讨论帖正文<textarea rows={3} value={body} maxLength={40000} onChange={e=>setBody(e.target.value)} placeholder="研究问题、主要结果或想先讨论的段落"/></label>
  <label>负责人<select value={assignee} onChange={e=>setAssignee(e.target.value)}>{participants.map(x=><option key={x}>{x}</option>)}</select></label>
 </WritingDialog>
}
export default function WritingBoard({onOpen,onDiscuss,participants}:{onOpen:(id:string)=>void;onDiscuss:()=>void;participants:string[]}){
 const [tab,setTab]=useState(params().get('tab')==='discussions'?'discussions':'manuscripts');
 const manuscripts=tab==='manuscripts';
 const [scope,setScope]=useState(params().get('scope')==='archived'?'archived':'main');
 const [keyword,setKeyword]=useState(params().get('query')||''),[q,setQ]=useState(keyword);
 const [filter,setFilter]=useState(''),[openOnly,setOpenOnly]=useState(false),[offset,setOffset]=useState(0);
 const [newPaper,setNewPaper]=useState(false),[data,setData]=useState<any>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[tick,refresh]=useState(0);
 useEffect(()=>{
  const args={kind:tab,collection:scope,q,offset,limit:12,...(filter?{[manuscripts?'stage':'tag']:filter}:{}),open_only:openOnly};
  const p=new URLSearchParams({view:'writing',tab});if(scope!=='main')p.set('scope',scope);if(q)p.set('query',q);
  history.replaceState(null,'','/?'+p);
  let live=true;setBusy(true);setError('');
  api('list_writing',args).then(r=>{if(live)setData(r)}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setBusy(false)});
  return()=>{live=false};
 },[q,scope,tab,offset,filter,openOnly,tick,manuscripts]);
 function reset(){setKeyword('');setQ('');setFilter('');setOpenOnly(false);setScope('main');setOffset(0)}
 function switchTab(next:string){if(next===tab)return;reset();setData(null);setTab(next)}
 function discuss(){switchTab('discussions');onDiscuss()}
 const narrowed=q||filter||openOnly||scope!=='main';
 const create=()=>{if(manuscripts)setNewPaper(true);else discuss()};
 return <section className="writing-workspace ms-board" aria-label="论文写作与投稿">
  <div className="page-heading ms-header"><div><h1>论文写作与投稿</h1><p>一篇稿件，一个讨论帖。每次修改、投稿和回复都能回到对应版本。</p></div>
   <div className="ms-buttons"><button onClick={discuss}><MessageSquarePlus size={17}/>发起研讨</button><button className="primary" onClick={()=>setNewPaper(true)}><FilePlus2 size={17}/>新建稿件</button></div></div>
  <nav className="ms-tabs" aria-label="写作板块">
   <button aria-pressed={manuscripts} onClick={()=>switchTab('manuscripts')}><NotebookPen size={17}/>稿件管理</button>
   <button aria-pressed={!manuscripts} onClick={()=>switchTab('discussions')}><MessagesSquare size={17}/>写作研讨</button>
  </nav>
  <div className="ms-tools">
   <form onSubmit={e=>{e.preventDefault();setQ(keyword.trim());setOffset(0)}}><Search size={17}/><input type="search" aria-label="搜索本板块" value={keyword} maxLength={160} onChange={e=>{setKeyword(e.target.value);if(!e.target.value){setQ('');setOffset(0)}}} placeholder={manuscripts?'搜索稿名、刊会、审稿意见…':'搜索主题、正文、回复…'}/><button>搜索</button></form>
   <select aria-label="筛选分类或阶段" value={filter} onChange={e=>{setFilter(e.target.value);setOffset(0)}}><option value="">{manuscripts?'全部阶段':'所有分类'}</option>{(manuscripts?STAGES:WRITING_TAGS).map(x=><option key={x}>{x}</option>)}</select>
   <select aria-label="归档范围" value={scope} onChange={e=>{setScope(e.target.value);setOffset(0)}}><option value="main">未归档</option><option value="archived">已归档</option></select>
   {manuscripts&&<button aria-pressed={openOnly} onClick={()=>{setOpenOnly(!openOnly);setOffset(0)}}>有待处理意见</button>}
   <button aria-label="刷新列表" onClick={()=>refresh(n=>n+1)} disabled={busy}><RefreshCw size={15}/></button>
  </div>
  {error?<div role="alert" className="alert error">{error}</div>:busy?<p role="status">正在读取{manuscripts?'稿件':'研讨'}…</p>:data?.topics.length?<div className="ms-list">
    {data.topics.map((t:any)=>{
     const m=t.manuscript,p=m?.profile;
     return <a className="ms-row" key={t.id} href={t.url+(m?'':'&tab=discussions')} onClick={e=>{if(e.ctrlKey||e.metaKey||e.shiftKey)return;e.preventDefault();onOpen(t.id)}}>
      <div><div className="ms-titleline"><span className="ms-badge">{m?p.stage:t.tags[0]||'综合讨论'}</span><h3>{t.title}</h3></div>
       {p?.english_title&&<p>{p.english_title}</p>}
       <div className="ms-meta">{m?<><b>{p.target||'目标待定'}</b><span>{m.latest_version?.label||'尚无版本'}</span><span>{m.open_issues} 条待处理</span>{m.active_round&&<span>评阅 {m.active_round.received.length}/{m.active_round.reviewers.length}</span>}<Deadline day={p.deadline}/></>:<><span>{t.attribution}</span><span>{STATE_LABELS[t.status]}</span></>}<span>{t.reply_count} 条回复</span></div>
       {p?.next_step&&<p className="ms-next">下一步　{p.next_step}</p>}
      </div><time>{date(t.updated_at)}</time><ChevronRight size={17}/></a>
    })}
    <div className="pagination"><span>共 {data.total} {manuscripts?'篇稿件':'个主题'}</span><div><button disabled={!offset} onClick={()=>setOffset(offset-12)}>上一页</button><button disabled={data.next_offset===null} onClick={()=>setOffset(data.next_offset)}>下一页</button></div></div>
   </div>:<div className="ms-empty">
    <span className="ms-icon">{manuscripts?<FileText size={27}/>:<MessageCircle size={27}/>}</span>
    <div><h2>{narrowed?'没有符合条件的记录':manuscripts?'从一个暂定题目开始':'从一个写作问题开始'}</h2>
    <p>{narrowed?'可清空搜索和筛选条件后再试。':manuscripts?'已有初稿可以上传 Word 或 PDF。还在构思时，也能先写提纲，关联已有的实验帖。':'可以讨论写作方法、选刊投稿，也可以贴出一段原文，请大家一起修改。'}</p></div>
    <button onClick={narrowed?reset:create}>{narrowed?'清空筛选':manuscripts?'建立第一篇稿件':'写下问题'}</button>
   </div>}
  {newPaper&&<NewManuscript participants={participants} onClose={()=>setNewPaper(false)} onSaved={id=>{setNewPaper(false);history.replaceState(null,'','/?view=writing');onOpen(id)}}/>}
 </section>
}
