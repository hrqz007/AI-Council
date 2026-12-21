'use client';
import {useEffect,useState,useRef} from 'react';
import {Plus,Download,Paperclip,ClipboardCopy,MessagesSquare,Pencil,BookOpen,RefreshCw} from 'lucide-react';
import {api} from '@/lib/forum-client';
import {SECTIONS,ACTION_NAMES,isOpenIssue} from '@/lib/writing-contracts';
import {Deadline} from './writing-common';
import ManuscriptEditor from './manuscript-editor';
import Markdown from './markdown';

type Section=typeof SECTIONS[number];
type EntryKind=keyof typeof ACTION_NAMES;
type Editing={kind:EntryKind;prior?:any;markdown?:string};
const sectionNames={versions:'稿件版本',submissions:'投稿记录',issues:'审稿意见',reviews:'独立评阅',decisions:'我的决定',history:'变更历史'};
const destinations:Record<EntryKind,Section>={profile:'history',version:'versions',submission:'submissions',issue:'issues',round:'reviews',report:'reviews',reveal:'reviews',decision:'decisions'};
const empty={versions:'先保存第一版，可上传附件或在线撰写。',submissions:'在这里记录投稿、返修、拒稿、转投和录用等进展。',issues:'逐条记录审稿意见，再补充处理方案、修改位置和回复。',reviews:'可以邀请 AgentA 和 AgentB 分别评阅同一个版本。',decisions:'写下最终取舍和理由，方便日后回看。',history:'还没有修改记录。'};
const add:Partial<Record<Section,[EntryKind,string]>>={versions:['version','保存新版本'],submissions:['submission','记录投稿进展'],issues:['issue','添加意见'],reviews:['round','发起独立评阅'],decisions:['decision','记录决定']};
const get=(key:string)=>new URLSearchParams(location.search).get(key);
const pretty=(s:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(s));

function Reports({reports,onIssue}:{reports:any[];onIssue?:(report:any)=>void}){
 return <>{reports?.map(x=><article key={x.by} className="ms-report"><h3>{x.by} <small>{x.shared?'共享账号 · 声明署名':'独立凭据'}</small></h3><Markdown body={x.body}/>{onIssue&&<button onClick={()=>onIssue(x)}>转为待处理意见</button>}</article>)}</>
}

function Entry({item,section,edit,closed,loading,readText}:{item:any;section:Section;edit:(e:Editing)=>void;closed:boolean;loading:boolean;readText:(f:any)=>void}){
 const {kind,by,created_at,revision,data:d}=item;
 const k=kind as EntryKind;
 const title=k==='version'?d.label:k==='submission'?d.event+' · '+d.venue:k==='issue'?'意见 '+d.number+' · '+d.reviewer:ACTION_NAMES[k];
 return <article className="ms-entry" id={item.id}>
  <header><div className="ms-titleline"><h3>{title}</h3>
   {d.status&&<span className={'ms-badge '+(isOpenIssue(d.status)?'ms-amber':'')}>{d.status}</span>}
   {d.version_label&&<span className="ms-badge">{d.version_label}</span>}
   {k==='issue'&&section==='issues'&&!closed&&<button onClick={()=>edit({kind:'issue',prior:d})}><Pencil size={15}/>处理意见</button>}
  </div><small>{by}{item.shared?'（声明署名）':''} · {pretty(created_at)}{section==='history'?' · 记录 '+revision:''}</small></header>
  {k==='profile'&&<div className="ms-lines"><p>{d.english_title}</p><p>{d.stage} · {d.target||'目标待定'}　{d.deadline}</p><p>{d.next_step}</p>{d.project_ids?.map((id:string)=><a href={'/?topic='+id} key={id}>{id} </a>)}</div>}
  {k==='submission'&&<div className="ms-meta"><span>发生于 {d.date}</span>{d.submission_no&&<span>稿号 {d.submission_no}</span>}{d.deadline&&<span>当时约定截止 {d.deadline}</span>}</div>}
  {d.notes&&<p className="ms-lines">{d.notes}</p>}
  {k==='issue'&&<><p className="ms-lines">{d.comment}</p><dl>
   {d.submission_label&&<><dt>关联投稿</dt><dd>{d.submission_label}</dd></>}
   {d.plan&&<><dt>处理方案</dt><dd>{d.plan}</dd></>}
   {(d.location||d.resolved_version_label)&&<><dt>修改位置</dt><dd>{d.resolved_version_label}　{d.location}</dd></>}
   {d.response&&<><dt>逐条回复</dt><dd>{d.response}</dd></>}
  </dl></>}
  {k==='round'&&<p className="ms-lines">{d.reviewers.join('、')}　{d.focus}</p>}
  {k==='report'&&<p className="ms-muted">已收到 {by} 的评语。结束本轮后可在汇总记录中查看。</p>}
  {k==='reveal'&&<><p>收到 {d.reports.length} / {d.reviewers.length} 份评语</p><Reports reports={d.reports} onIssue={closed?undefined:x=>edit({kind:'issue',prior:{reviewer:x.by,comment:x.body,version_id:d.version_id,version_label:d.version_label}})}/></>}
  {d.files?.map((f:any)=><div key={f.id} className="ms-file">
   <Paperclip size={15}/><span>{f.filename}</span>
   {f.available?<>{/\.pdf$/i.test(f.filename)&&<a target="_blank" rel="noopener noreferrer" href={'/api/files/'+f.id+'?preview=1'}>预览</a>}
   {!closed&&k==='version'&&/\.(md|txt)$/i.test(f.filename)&&f.size_bytes<=160000&&<button disabled={loading} onClick={()=>readText(f)}><Pencil size={14}/>基于此稿修改</button>}
   <a href={'/api/files/'+f.id} download><Download size={15}/>下载</a></>:<span className="ms-due">文件当前不可用</span>}
   <details><summary>校验信息</summary><code>{f.id} · SHA256 {f.sha256}</code></details>
  </div>)}
 </article>
}

export default function ManuscriptPanel({topic,head,participants,closed,onSaved}:{topic:any;head:any;participants:string[];closed:boolean;onSaved:()=>Promise<void>}){
 const [section,setSection]=useState<Section>(()=>SECTIONS.find(x=>x===get('ms'))||'versions');
 const [offset,setOffset]=useState(0),[open,setOpen]=useState(false),[selected,setSelected]=useState(get('entry')||'');
 const [editor,setEditor]=useState<Editing|null>(null),[result,setResult]=useState<any>(null),[tick,refresh]=useState(0);
 const [loading,setLoading]=useState(true),[working,setWorking]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const topic_id=topic.id,h=result?.revision>=head.revision?result.head:head,p=h.profile,round=h.active_round;
 const rev=useRef<number|undefined>(undefined);
 useEffect(()=>{
  const url=new URL(location.href);url.searchParams.set('ms',section);if(!selected)url.searchParams.delete('entry');
  history.replaceState(null,'',url.pathname+url.search+url.hash);
  let live=true;setError('');setLoading(true);
  const args:any={topic_id,section,offset,limit:8,open_only:section==='issues'&&open};
  if(offset)args.as_of=rev.current;
  if(selected&&section==='history')args.entry_id=selected;
  api('read_manuscript',args).then(r=>{
   if(!live)return;rev.current=r.as_of;
   if(!r.entries.length&&offset>0){setOffset(0);return}
   setResult(r);
  }).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoading(false)});
  return()=>{live=false};
 },[topic_id,head.revision,section,offset,open,tick,selected]);
 function tab(key:Section){setSelected('');setOffset(0);setSection(key);setOpen(false);setMessage('')}
 function reload(){setOffset(0);refresh(x=>x+1)}
 function saved(kind:EntryKind){setEditor(null);tab(destinations[kind]);setMessage('已保存。');reload();void onSaved()}
 async function readText(f:any){
  setWorking(true);setError('');
  try{
   const r=await fetch('/api/files/'+f.id,{credentials:'same-origin',cache:'no-store'});
   if(!r.ok)throw Error('读取稿件失败，请确认文件仍然可用。');
   const b=await r.arrayBuffer();
   const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b))).map(x=>x.toString(16).padStart(2,'0')).join('');
   if(sha!==f.sha256)throw Error('稿件校验不一致，未打开。');
   const text=new TextDecoder('utf-8',{fatal:true}).decode(b);
   if(text.length>40000)throw Error('文件超过 40,000 字符，请下载修改后上传新版本。');
   setEditor({kind:'version',markdown:text});
  }catch(e:any){setError(e.message)}finally{setWorking(false)}
 }
 async function exportResponses(){
  setWorking(true);setError('');
  try{
   const items:any[]=[];let position:number|null=0;
   do{
    const page=await api('read_manuscript',{topic_id,section:'issues',limit:20,offset:position,as_of:h.revision});
    items.push(...page.entries);position=page.next_offset;
   }while(position!==null);
   const content=['# '+topic.title+' · 审稿意见逐条回复（工作稿）','共 '+items.length+' 条意见，其中 '+h.open_issues+' 条待处理。',...items.sort((a,b)=>a.data.number-b.data.number).map(({data:d})=>[
    '## '+d.number+'. '+d.reviewer+' · '+d.status,d.submission_label||d.version_label||'',d.comment.split('\n').map((s:string)=>'> '+s).join('\n'),
    '**处理方案**　'+(d.plan||'待补充'),'**逐条回复**　'+(d.response||'待补充'),'**修改位置**　'+[d.resolved_version_label,d.location].filter(Boolean).join(' · ')
   ].filter(Boolean).join('\n\n'))].join('\n\n');
   const url=URL.createObjectURL(new Blob([content],{type:'text/markdown;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='审稿回复工作稿-'+topic_id.slice(-8)+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
  }catch(e:any){setError(e.message)}finally{setWorking(false)}
 }
 const [prompt,setPrompt]=useState('');
 const action=add[section],blocked=(section==='submissions'||section==='reviews')&&!h.version_count;
 const request=round?'请独立评阅议事厅稿件《'+topic.title+'》。主题 '+topic_id+'，评阅轮次 '+round.id+'。先用 read_manuscript 查 versions 栏，找到 '+round.version_label+'（'+round.version_id+'），读取并校验对应真实附件。只依据这一版和原始证据作判断。'+(round.focus?'重点为 '+round.focus+'。':'')+'请以你的真实署名提交，调用 save_manuscript，kind 为 report，data 仅含 round_id 和 body。提交前重读最新 revision，不要将评语发到普通回复，不对外投稿。':'';
 return <section className="writing-workspace ms-panel" aria-label="稿件管理">
  <div className="ms-summary">
   <div className="ms-titleline"><span className="ms-badge">{p.stage}</span><h2>{p.target||'目标期刊或会议待定'}</h2><Deadline day={p.deadline}/></div>
   {p.english_title&&<p>{p.english_title}</p>}
   <div className="ms-meta"><b>当前版本　{h.latest_version?.label||'尚未上传'}</b><span>投稿记录 {h.submission_count}</span><span>待处理意见 {h.open_issues} / {h.issue_count}</span>
    {result?.projects.map((x:any)=><a key={x.id} href={'/?topic='+x.id} target="_blank" rel="noreferrer"><BookOpen size={14}/> {x.title}</a>)}</div>
   {p.next_step&&<p className="ms-next">下一步　{p.next_step}</p>}
   <div className="ms-buttons">{!closed&&<button onClick={()=>setEditor({kind:'profile'})} disabled={!result||loading}><Pencil size={15}/>编辑稿件资料</button>}<button onClick={()=>document.getElementById('topic-summary')?.scrollIntoView({block:'start'})}><MessagesSquare size={15}/>前往讨论</button></div>
  </div>
  <nav className="ms-tabs" aria-label="稿件栏目">{SECTIONS.map(key=><button key={key} aria-pressed={key===section} onClick={()=>tab(key)}>{sectionNames[key]}{key==='issues'&&h.open_issues>0&&<span>{h.open_issues}</span>}{key==='reviews'&&round&&<span>进行中</span>}</button>)}</nav>
  <div className="ms-panel-body">
   <div className="ms-buttons">
    {action&&!closed&&!(round&&section==='reviews')&&<button disabled={!result||loading||blocked} className="primary" onClick={()=>setEditor({kind:action[0]})}><Plus size={16}/>{action[1]}</button>}
    {blocked&&<button onClick={()=>tab('versions')}>请先保存一版稿件</button>}
    {section==='issues'&&<><button aria-pressed={open} onClick={()=>{setOpen(v=>!v);setOffset(0)}}>仅看待处理</button>
     <button onClick={exportResponses} disabled={!h.issue_count||working}><Download size={15}/>导出全部回复工作稿</button></>}
    {selected&&<button onClick={()=>tab('history')}>查看全部变更</button>}
    <button onClick={reload} disabled={loading} aria-label="刷新稿件"><RefreshCw size={15}/></button>
   </div>
   {message&&<p className="ms-message" role="status">{message}</p>}{error&&<div role="alert" className="alert error">{error}</div>}
   {section==='reviews'&&round&&<section className="ms-round"><h3>{round.version_label} · 已收到 {round.received.length} / {round.reviewers.length} 份评语</h3>
    <p>{round.reviewers.map((r:string)=>r+(round.received.includes(r)?' 已提交':' 待提交')).join('　')}</p>
    {round.focus&&<p>{round.focus}</p>}<p>请在各自的会话里交给评阅者。本轮结束前，只有你可以在稿件页查看评语。共享账号的署名不能证明独立身份。</p>
    <div className="ms-buttons"><button onClick={async()=>{try{await navigator.clipboard.writeText(request);setMessage('已复制评阅任务，可分别交给评阅者。')}catch{setPrompt(request)}}}><ClipboardCopy size={16}/>复制评阅任务</button>
     {!closed&&<button onClick={()=>setEditor({kind:'reveal'})}>结束本轮并展示意见</button>}</div>
    {prompt===request&&<textarea readOnly value={request} rows={6} onFocus={e=>e.target.select()}/>}
    <Reports reports={result?.active_reports}/>
   </section>}
   {loading?<p role="status">正在读取稿件记录…</p>:!error&&result?.entries.length===0?<p className="ms-muted">{open?'当前没有待处理的意见。':selected?'未找到这条记录。':empty[section]}</p>:result?.entries.map((x:any)=><Entry key={x.id} item={x} section={section} edit={setEditor} closed={closed} loading={working} readText={readText}/>)}
   {result&&(offset>0||result.next_offset!==null)&&<div className="pagination"><button disabled={loading||!offset} onClick={()=>setOffset(offset-8)}>上一页</button><span>第 {offset/8+1} 页</span><button disabled={loading||result.next_offset===null} onClick={()=>setOffset(result.next_offset)}>下一页</button></div>}
  </div>
  {editor&&<ManuscriptEditor {...editor} topic={topic} head={h} projects={result?.projects??[]} participants={participants} onSaved={saved} onClose={()=>setEditor(null)} onReload={()=>{setEditor(null);reload()}}/>}
 </section>
}
