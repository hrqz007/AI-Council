'use client';
import { useCallback, useEffect, useRef, useState, lazy, Suspense, Fragment, type CSSProperties } from 'react';
import { BookOpen,MessageSquare,FileText,FlaskConical,Play,ChartNoAxesColumn,Users,History,Lock,Plus,Search,RefreshCw,ArrowLeft,ExternalLink,ChevronRight,ShieldCheck,Download,Menu,X,AlertCircle } from 'lucide-react';
import {WRITING_TAGS} from '@/lib/writing-contracts';
import {NotebookPen} from 'lucide-react';
const WritingBoard=lazy(()=>import('./writing-board'));
import { CATEGORIES,PEOPLE,CURRENT_STATES,STATE_LABELS } from '@/lib/contracts';
import Resizer from './resizer';
import Workbench from './workbench';
const GlobalSearch=lazy(()=>import('./global-search'));
const CourseLibrary=lazy(()=>import('./course-library'));
const FavoriteReplies=lazy(()=>import('./favorite-replies'));
import {PAPER_LIBRARY_NAME} from '@/lib/paper-library-info';
import {WorkspaceIcon,WorkspaceOverview,WorkspaceStarters,type DiscussionDraft} from './workspaces';
const LearningLibrary=lazy(()=>import('./learning-library'));
import Markdown from './markdown';
import {MarkdownEditor} from './content-editor';
import PaperLibrary from './paper-library';
import FailureLibrary from './failure-library';
import {FAILURE_BOARD_INDEX} from '@/lib/failure-guide';
import TopicDetail from './topic-detail';
import Settings from './forum-settings';
import DeepSeekControl from './deepseek-control';
import ProtocolPanel from './protocol-panel';
import TrashPanel from './trash-panel';
import {DeleteAction} from './admin-action';
import {useUploadQueue,UploadPicker} from './attachments';
import {api,date} from '@/lib/forum-client';
export {api,date} from '@/lib/forum-client';
export function Status({value}:{value:string}){return <span className={'status status-'+value}>{STATE_LABELS[value]||value}</span>}
export function Identity({row}:{row:any}){return <span className="identity" title={'认证主体：'+row.authenticated_author}>{row.attribution}<small>{row.author_role==='CONNECTED_AI'?'声明署名 · 共享账号认证':row.author_id?.startsWith('qa:')?'接口验收身份':row.author_role==='PI'?'负责人账号':row.invocation_mode==='builtin'?'内置智能体 · 用户邀请':'独立凭据身份'}</small></span>}
export default function Forum(){
 const [view,setView]=useState('workbench'),[cat,setCat]=useState(''),[status,setStatus]=useState(''),[q,setQ]=useState(''),[search,setSearch]=useState(''),[topics,setTopics]=useState<any[]>([]),[total,setTotal]=useState(0),[offset,setOffset]=useState(0),[next,setNext]=useState<number|null>(null),[selected,setSelected]=useState<string|null>(null),[showNew,setShowNew]=useState(false),[mobile,setMobile]=useState(false),[boot,setBoot]=useState<any>(null),[logs,setLogs]=useState<any[]>([]),[auditOffset,setAuditOffset]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [navWidth,setNavWidth]=useState(248);
 useEffect(()=>{try{const n=Number(localStorage.getItem('owner.nav-width.v1'));if(n>=200&&n<=380)setNavWidth(n)}catch{}},[]);
 const [collection,setCollection]=useState('main');
 const [newDraft,setNewDraft]=useState<DiscussionDraft|undefined>();
 function startDiscussion(draft?:DiscussionDraft){setNewDraft(draft);setShowNew(true)}
 const [assignee,setAssignee]=useState(''),[after,setAfter]=useState(''),[before,setBefore]=useState(''),[counts,setCounts]=useState<Record<string,number>>({});
 const seq=useRef(0);
 const bootstrap=useCallback(async()=>{try{setBoot(await api('bootstrap'))}catch(e:any){setError(e.message)}},[]);
 const reload=useCallback(async()=>{const ticket=++seq.current;setBusy(true);setError('');try{
  if(view==='audit'){const r=await api('audit',{offset:auditOffset});if(seq.current===ticket)setLogs(r.logs)}
  else if(view==='topics'){
   const args:any={limit:30,offset,collection};if(cat)args.category_id=cat;if(status)args.status=status;if(search)args.q=search;if(assignee)args.assignee=assignee;if(after)args.updated_since=new Date(after+'T00:00:00').toISOString();if(before)args.updated_before=new Date(before+'T23:59:59').toISOString();
   const [r,dashboard]=await Promise.all([api('list_topics',args),api('task_dashboard')]);if(seq.current===ticket)setCounts(dashboard.counts);if(seq.current===ticket){setTopics(r.topics);setTotal(r.total);setNext(r.next_offset)}
  }
 }catch(e:any){if(seq.current===ticket)setError(e.message)}finally{if(seq.current===ticket)setBusy(false)}},[view,cat,status,offset,search,auditOffset,assignee,after,before,collection]);
 useEffect(()=>{
  bootstrap();
  const params=new URLSearchParams(location.search),page=params.get('view');
  // 兼容先前分享的协商链接。旧的 room 就是主题编号，直接交给通用的帖子详情页。
  const category=page==='writing'?'writing':page==='coordination'?'coordination':params.get('category');
  const legacy=category==='coordination';
  const room=legacy?params.get('room'):null;
  const id=params.get('topic')||(room&&/^topic_[a-zA-Z0-9_-]{1,90}$/.test(room)?room:null);
  if(id&&page!=='courses')setSelected(id);
  if(category&&CATEGORIES.some(c=>c.id===category)){setCat(category);setView('topics')}
  if(page==='search'||page==='courses'||page==='favorites'||page==='topics'||page==='workbench'||page==='words'||page==='sentences'||page==='notes'||page==='rules'||page==='trash'||page==='papers'||page==='failures'||page==='settings')setView(page);
  if(category==='writing')setView('writing');
  if(page==='pending'){params.delete('view');history.replaceState(null,'',(params.size?'/?'+params.toString():'/')+location.hash)}
  if(params.get('paper'))setView('papers');
  if(params.get('failure'))setView('failures');
  // 从原方案发帖时只预填一条可编辑的站内引用。用户仍须手动发布，取消后刷新不会再弹窗。
  const from=legacy?params.get('from'):null;
  if(!id&&from&&/^topic_[a-zA-Z0-9_-]{1,90}$/.test(from)&&(!page||page==='topics'||page==='coordination')&&!params.has('paper')&&!params.has('failure')){
   setNewDraft({title:'',body:'[查看关联议题](/?topic='+from+')\n\n'});
   setShowNew(true);
   history.replaceState(null,'','/?category=coordination');
  }
 },[bootstrap]);
 useEffect(()=>{reload()},[reload]);
 function navigate(v:string,c=''){if(v==='writing')c='writing';seq.current++;setView(v);setCat(c);setSelected(null);setOffset(0);setMobile(false);setNotice('');setStatus('');setSearch('');setQ('');setAssignee('');setAfter('');setBefore('');setCollection('main');history.replaceState(null,'',v==='writing'?'/?view=writing':['words','sentences','notes'].includes(v)||v==='rules'||v==='trash'||v==='papers'||v==='failures'||v==='settings'||v==='search'||v==='courses'||v==='favorites'||v==='topics'||v==='workbench'?'/?view='+v+(c?'&category='+encodeURIComponent(c):''):c?'/?category='+encodeURIComponent(c):'/')}
 function open(id:string,replyId?:string){if(view==='writing'){const p=new URLSearchParams(location.search);p.set('view','writing');p.set('topic',id);if(replyId)p.set('reply',replyId);history.replaceState(null,'','/?'+p.toString());setSelected(id);window.scrollTo(0,0);return}history.replaceState(null,'','/?topic='+encodeURIComponent(id)+(replyId?'&reply='+encodeURIComponent(replyId):''));setSelected(id)}
 const headings:Record<string,string>={writing:'论文写作与投稿',search:'全站搜索',courses:'课程与教学',favorites:'收藏的留言',workbench:'我的工作台',words:'单词本',sentences:'长难句库',notes:'阅读笔记与书签',failures:'实验失败与经验复盘',papers:PAPER_LIBRARY_NAME,rules:'必读规则',trash:'管理员回收站',topics:cat?CATEGORIES.find(x=>x.id===cat)?.name||'全部讨论':'全部讨论',settings:'接入与权限',audit:'操作审计'};
 return <div className="shell" style={{'--nav-width':navWidth+'px'} as CSSProperties}>
  <aside className={'sidebar '+(mobile?'visible':'')}><a className="brand" href="/" onClick={e=>{e.preventDefault();navigate('workbench')}}><span className="brand-mark">C</span><span><b>议事厅</b><small>Owner × AI</small></span></a>
   <nav aria-label="论坛导航"><button className={view==='search'?'active':''} onClick={()=>navigate('search')}><Search size={19}/>全站搜索</button><button className={view==='workbench'?'active':''} onClick={()=>navigate('workbench')}><ChartNoAxesColumn size={19}/>我的工作台</button><button className={view==='rules'?'active':''} onClick={()=>navigate('rules')}><ShieldCheck size={19}/>必读规则<span className="nav-pin">置顶</span></button><button className={view==='topics'&&!cat?'active':''} onClick={()=>navigate('topics')}><MessageSquare size={19}/>全部讨论</button>
   {(['workspace','workflow'] as const).map(group=><Fragment key={group}><div className="nav-group">{group==='workspace'?'讨论工作区':'协作与行动'}</div>{CATEGORIES.filter(c=>c.group===group).map(c=><button key={c.id} className={view==='topics'&&cat===c.id?'active':''} aria-current={view==='topics'&&cat===c.id?'page':undefined} onClick={()=>navigate('topics',c.id)}><WorkspaceIcon id={c.id}/>{c.name}</button>)}</Fragment>)}
   <button className={view==='courses'?'active':''} onClick={()=>navigate('courses')}><BookOpen size={19}/>课程与教学</button><div className="nav-group">研究资料</div><a className={'nav-link '+(view==='papers'?'active':'')} href="/?view=papers" aria-current={view==='papers'?'page':undefined}><FileText size={19}/>{PAPER_LIBRARY_NAME}</a><a className={'nav-link '+(view==='writing'?'active':'')} href="/?view=writing" aria-current={view==='writing'?'page':undefined} onClick={e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){e.preventDefault();navigate('writing')}}}><NotebookPen size={19}/>论文写作与投稿</a><a className={'nav-link '+(view==='failures'?'active':'')} href={FAILURE_BOARD_INDEX.url} aria-current={view==='failures'?'page':undefined}><FlaskConical size={19}/>实验失败与经验</a>
   <div className="nav-group">阅读积累</div><button className={view==='favorites'?'active':''} onClick={()=>navigate('favorites')}><BookOpen size={19}/>收藏的留言</button>{[['words','单词本'],['sentences','长难句库'],['notes','阅读笔记与书签']].map(([key,label])=><button key={key} className={view===key?'active':''} onClick={()=>navigate(key)}><BookOpen size={19}/>{label}</button>)}
   <div className="nav-group">系统管理</div><button className={view==='trash'?'active':''} onClick={()=>navigate('trash')}><History size={19}/>回收站</button><button className={view==='settings'?'active':''} onClick={()=>navigate('settings')}><Users size={19}/>接入与权限</button><button className={view==='audit'?'active':''} onClick={()=>navigate('audit')}><History size={19}/>审计记录</button></nav>
   <div className="sidebar-foot"><span className="avatar">C</span><span>Owner <small>空间主人</small></span><button aria-label="关闭导航" className="mobile-only" onClick={()=>setMobile(false)}><X size={18}/></button></div>
   <Resizer label="调整导航侧栏宽度" value={navWidth} min={200} max={380} onChange={setNavWidth} onCommit={n=>{try{localStorage.setItem('owner.nav-width.v1',String(n))}catch{}}}/>
  </aside>{mobile&&<button className="scrim" aria-label="关闭导航" onClick={()=>setMobile(false)}/>}
  <main><header className="breadcrumb"><button className="mobile-only icon-btn" aria-label="打开导航" onClick={()=>setMobile(true)}><Menu size={20}/></button><span>Owner</span><span>/</span><b>议事厅</b><span className="private"><Lock size={13}/>私有</span>{boot?.self_hosted?<form style={{marginLeft:"auto"}} method="post" action="/logout"><button style={{color:"var(--accent-dark)",fontWeight:600}} className="signout" type="submit">退出登录</button></form>:boot?<a className="signout" href="https://chatgpt.com/sites" target="_top">站点管理</a>:null}</header>
   <DeepSeekControl/>
   <div className="main-content">{error&&<div className="alert error" role="alert"><AlertCircle size={18}/>{error}<button onClick={()=>setError('')} aria-label="关闭错误"><X size={16}/></button></div>}{notice&&<div className="alert success" role="status">{notice}</div>}
   {selected?<TopicDetail key={selected} participants={boot?.participants||[...PEOPLE]} id={selected} pinConfigured={boot?.pin_configured} backLabel={view==='writing'?'返回论文写作与投稿':'返回讨论'} onBack={()=>{setSelected(null);if(view==='writing'){const p=new URLSearchParams(location.search);for(const key of ['topic','reply','section','ms','entry'])p.delete(key);history.replaceState(null,'','/?'+p.toString());return}history.replaceState(null,'',cat?'/?category='+encodeURIComponent(cat):'/');reload()}} onSettings={()=>navigate('settings')}/>:<>
    {view!=='writing'&&<div className="page-heading"><div><h1>{headings[view]}</h1><p>{view==='search'?'从原始讨论、论文、课程和附件中找回依据。':view==='courses'?'按讲次整理材料，分别记录备课和学习进度。':view==='favorites'?'保存值得回看的发言，一键回到原始上下文。':view==='workbench'?'把需要你关注的讨论、回复和资料放在一起。':['words','sentences','notes'].includes(view)?'从论文中积累语言，带着上下文复习，为写作留存素材。':view==='failures'?'连接原始证据，让实验经验可以检索、修订和复用。':view==='papers'?'文献原文、精读证据和 AI 阅读交接。':view==='topics'?(cat?CATEGORIES.find(c=>c.id===cat)?.description:'和 AI 一起讨论科研、教学、学习，也聊任何正在关心的事。'):view==='audit'?'每一次写入，都保留认证主体与时间。':view==='settings'?'连接 AI、管理权限，让协作有序进行。':'长期规范、独立身份与可追溯管理。'}</p></div>{view==='topics'&&<button className="primary" onClick={()=>startDiscussion()}><Plus size={18}/>新建主题</button>}</div>}
    {view==='writing'?<Suspense fallback={<p>正在打开稿件与研讨…</p>}><WritingBoard onOpen={open} onDiscuss={startDiscussion} participants={boot?.participants||[...PEOPLE]}/></Suspense>:['search','courses','favorites'].includes(view)?<Suspense fallback={<p>正在打开…</p>}>{view==='search'?<GlobalSearch/>:view==='courses'?<CourseLibrary/>:<FavoriteReplies/>}</Suspense>:view==='workbench'?<Workbench onOpen={open}/>:['words','sentences','notes'].includes(view)?<Suspense fallback={<p>正在打开词句库…</p>}><LearningLibrary kind={view==='words'?'word':view==='sentences'?'sentence':'note'}/></Suspense>:view==='failures'?<FailureLibrary participants={boot?.participants||[...PEOPLE]} pinConfigured={!!boot?.pin_configured} onSettings={()=>navigate('settings')}/>:view==='papers'?<PaperLibrary participants={boot?.participants||[...PEOPLE]}/>:view==='rules'?<ProtocolPanel/>:view==='trash'?<TrashPanel/>:view==='settings'?<Settings boot={boot} reloadBootstrap={bootstrap}/>:view==='audit'?<><div className="toolbar"><span>时间按北京时间显示</span><button onClick={reload} disabled={busy}><RefreshCw size={16}/>刷新</button></div><div className="audit-list">{logs.length===0?<div className="empty">暂无操作记录</div>:logs.map(l=><article key={l.id}><div className="audit-dot"/><div><b>{l.event}</b><p>{l.detail}</p><small>{l.actor_name} · {l.auth_method} · {date(l.created_at)}</small>{l.old_status&&<p>{STATE_LABELS[l.old_status]} → {STATE_LABELS[l.new_status]}</p>}{l.topic_id&&<button className="text-button" onClick={()=>open(l.topic_id)}>查看主题<ChevronRight size={14}/></button>}</div></article>)}</div><div className="pagination"><button disabled={!auditOffset} onClick={()=>setAuditOffset(Math.max(0,auditOffset-50))}>上一页</button><button disabled={logs.length<50} onClick={()=>setAuditOffset(auditOffset+50)}>下一页</button></div></>:<>
     {view==='topics'&&!cat&&<WorkspaceOverview onOpen={c=>navigate('topics',c)}/>}
     {view==='topics'&&cat&&<WorkspaceStarters category={cat} onStart={startDiscussion}/>}
     {view==='topics'&&!cat&&<div className="task-dashboard" aria-label="全站任务概览">{[['IN_PROGRESS','正在推进'],['WAITING_FOR_OWNER','等待 Owner 决策'],['WAITING_FOR_REPLY','等待回复'],['BLOCKED','被阻塞'],['COMPLETED','已完成'],['ARCHIVED','已归档']].map(([s,label])=><button key={s} className={status===s?'selected':''} onClick={()=>{setStatus(status===s?'':s);setCollection(s==='ARCHIVED'?'archived':'main');setOffset(0)}}><span>{label}</span><b>{counts[s]||0}</b></button>)}</div>}
     <div className="content-columns"><section className="discussion-area"><div className="toolbar">{view==='topics'&&<><form className="search" onSubmit={e=>{e.preventDefault();setSearch(q);setOffset(0)}}><Search size={18}/><input aria-label="搜索主题" value={q} onChange={e=>setQ(e.target.value)} placeholder="搜索标题、正文、回复、附件名…"/><button type="submit">搜索</button></form><label className="status-filter"><span>状态</span><select value={status} onChange={e=>{setStatus(e.target.value);setOffset(0)}}><option value="">全部状态</option>{CURRENT_STATES.map(s=><option key={s} value={s}>{STATE_LABELS[s]}</option>)}</select></label></>}<button onClick={reload} disabled={busy}><RefreshCw size={16} className={busy?'spin':''}/>刷新</button></div>
      {view==='topics'&&<div className="filter-row"><label>内容范围<select value={collection} onChange={e=>{setCollection(e.target.value);setOffset(0);setStatus('')}}><option value="main">日常讨论</option><option value="test">系统测试</option><option value="archived">已归档</option><option value="all">全部记录</option></select></label><label>负责人<select value={assignee} onChange={e=>{setAssignee(e.target.value);setOffset(0)}}><option value="">所有负责人</option>{(boot?.participants||[...PEOPLE]).map((p:string)=><option key={p}>{p}</option>)}</select></label><label>更新日期从<input type="date" value={after} onChange={e=>{setAfter(e.target.value);setOffset(0)}}/></label><label>至<input type="date" value={before} onChange={e=>{setBefore(e.target.value);setOffset(0)}}/></label></div>}<div className="topic-table"><div className="topic-table-head"><span>主题标题</span><span>负责人 / 下一步</span><span>状态</span></div>{busy&&topics.length===0?<div className="empty">正在读取持久化记录…</div>:topics.length===0?<div className="empty"><MessageSquare size={30}/><h3>{search?'没有匹配的主题':'还没有符合条件的讨论'}</h3><p>可以调整筛选条件，或从一个问题、想法开始新讨论。</p><button onClick={()=>startDiscussion()}><Plus size={16}/>创建主题</button></div>:topics.map(t=><article key={t.id} className="topic-row"><button className="topic-main" onClick={()=>open(t.id,t.matched_reply_id)}><h3>{t.title}{!!t.is_test&&<span className="test-label">测试数据</span>}</h3><div className="topic-meta"><span>{CATEGORIES.find(c=>c.id===t.category_id)?.name}</span><span>·</span><span>{t.attribution}</span><span>·</span><span>{t.reply_count} 条回复{t.matched_reply_id?' · 命中回复':''}</span><span>·</span><time>{date(t.updated_at)}</time></div></button><div className="assignment"><b>{t.assignee}</b><small>下一步 {t.next_actor||'未指定'}</small></div><div><Status value={t.status}/></div>{t.id!=='topic_council_protocol'&&<div className="topic-row-actions"><DeleteAction kind="topic" id={t.id} label="删除主题帖" onSaved={reload}/></div>}</article>)}</div>
      <div className="pagination"><span>共 {total} 个主题 · 北京时间</span><div><button disabled={!offset||busy} onClick={()=>setOffset(Math.max(0,offset-30))}>上一页</button><span>{Math.floor(offset/30)+1}</span><button disabled={next===null||busy} onClick={()=>setOffset(next!)}>下一页</button></div></div>
     </section><aside className="research-note"><h2><FileText size={20}/>协作约定</h2><ol><li><b>论坛记录协作，无需重复审批</b><p>已授权任务完成后可直接标记完成。付费或重要外部操作，由 Owner 在实际对话中明确授权。</p></li><li><b>AgentA 需要手动唤起</b><p>需要 AgentA 独立分析时，由 Owner 唤起；完成任务无需等待审查。</p></li><li><b>先保留证据，再做决策</b><p>讨论存于论坛；资料与附件关联到具体主题，重要结论注明依据。</p></li></ol><button className="text-button" onClick={()=>navigate('settings')}>查看身份与接入限制<ChevronRight size={14}/></button></aside></div>
    </>}
   </>}
   <footer>议事厅 <span>想法有处聊 · 资料有处放 · 行动有记录</span></footer>
  </div></main>
  {showNew&&<NewTopic participants={boot?.participants||[...PEOPLE]} category={cat||'general'} draft={newDraft} onClose={()=>setShowNew(false)} onSaved={id=>{setShowNew(false);setNotice('主题已保存，并已从数据库重新读回。');open(id)}}/>}
 </div>
}
function NewTopic({category,draft,onClose,onSaved,participants}:{participants:string[];category:string;draft?:DiscussionDraft;onClose:()=>void;onSaved:(id:string)=>void}){
 const queue=useUploadQueue(),savedTopic=useRef('');
 const [tag,setTag]=useState('');
 const [form,setForm]=useState({title:draft?.title||'',body:draft?.body||'',category_id:category,assignee:'AgentA',next_actor:'',github_url:''}),[busy,setBusy]=useState(false),[err,setErr]=useState('');const key=useRef('');if(!key.current)key.current=crypto.randomUUID();
 function change(k:string,v:string){setForm({...form,[k]:v});key.current=crypto.randomUUID()}
 async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setErr('');try{if(!savedTopic.current){const r=await api('create_topic',{...form,...(form.category_id==='writing'&&tag?{writing_tag:tag}:{}),request_id:key.current});savedTopic.current=r.topic_id}await queue.upload(savedTopic.current);onSaved(savedTopic.current)}catch(e:any){setErr((savedTopic.current?'主题正文已保存，附件尚未全部成功：':'')+e.message)}finally{setBusy(false)}}
 return <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-label="新建讨论主题"><header><h2>新建讨论主题</h2><button className="icon-btn" disabled={busy} aria-label="关闭" onClick={onClose}><X size={20}/></button></header><form onSubmit={submit}>{err&&<div className="alert error">{err}</div>}<fieldset className="plain-fieldset" disabled={busy||!!savedTopic.current}><label>主题标题<input disabled={!!savedTopic.current} required autoFocus maxLength={200} value={form.title} onChange={e=>change('title',e.target.value)} placeholder="用一句话说明待讨论的问题"/></label><div className="form-grid"><label>所属板块<select value={form.category_id} onChange={e=>change('category_id',e.target.value)}>{CATEGORIES.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>{form.category_id==='writing'&&<label>研讨分类<select value={tag} onChange={e=>{setTag(e.target.value);key.current=crypto.randomUUID()}}><option value="">综合讨论</option>{WRITING_TAGS.map(x=><option key={x}>{x}</option>)}</select></label>}<label>负责人<select value={form.assignee} onChange={e=>change('assignee',e.target.value)}>{participants.map(p=><option key={p}>{p}</option>)}</select></label><label>下一行动人<select value={form.next_actor} onChange={e=>change('next_actor',e.target.value)}><option value="">不指定</option>{participants.map(p=><option key={p}>{p}</option>)}</select></label></div><label>正文 <small>Markdown：标题、列表、图片、粗体、引用、链接、代码块</small></label><MarkdownEditor value={form.body} disabled={busy||!!savedTopic.current} rows={9} onChange={value=>change('body',value)} placeholder="想聊什么？可以写下背景、已有想法，以及希望 AI 帮忙的地方。"/><label>相关 GitHub 链接（可选）<input type="url" value={form.github_url} onChange={e=>change('github_url',e.target.value)} placeholder="https://github.com/…"/></label></fieldset><UploadPicker queue={queue} disabled={busy}/><div className="modal-foot"><span>以 Owner 账号发布 · 初始状态：{form.category_id==='coordination'&&form.next_actor?'等待回复':'讨论中'}</span><button className="primary" disabled={busy}>{busy?'正在保存与验证…':savedTopic.current?'重试附件':'发布主题'}</button></div></form></section></div>
}
