'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api} from '@/lib/forum-client';
import {ACTION_NAMES,STAGES,JOURNAL_EVENTS,STATES_ISSUE,isOpenIssue} from '@/lib/writing-contracts';
import {WritingDialog,ProfileFields} from './writing-common';
import {useUploadQueue,UploadPicker} from './attachments';
import {MarkdownEditor} from './content-editor';

type Kind=keyof typeof ACTION_NAMES;
type FieldData=Record<string,any>;
const labels:Record<Kind,string>={profile:'编辑稿件资料',version:'保存新版本',submission:'记录投稿进展',issue:'记录审稿意见',round:'发起独立评阅',report:'提交评阅',reveal:'结束本轮评阅',decision:'记录 Owner 的决定'};
const helps:Partial<Record<Kind,string>>={version:'保留所有旧版本。Word（.doc、.docx）和 PDF 可下载修改后上传。',submission:'只更新站内记录和稿件阶段，不会向外投稿。',issue:'历史修改会保留在「变更历史」。',round:'需在各自的会话中唤起评阅者。',reveal:'结束后不能再向本轮提交意见。',profile:'标题与正文可用页面上方的「编辑主题」修改。'};
const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const blankIssue={reviewer:'',comment:'',version_id:'',submission_id:'',plan:'',location:'',response:'',status:'待处理',resolved_version_id:''};
function initial(kind:Kind,h:any,prior?:any){
 const v=h.latest_version?.id||'';
 switch(kind){
  case 'profile':return h.profile;
  case 'version':return {label:'',notes:'',stage:h.profile.stage,attachment_ids:[]};
  case 'submission':return {venue:h.profile.target,date:today(),event:'已投稿',version_id:v,submission_no:'',deadline:'',notes:'',attachment_ids:[]};
  case 'round':return {version_id:v,reviewers:['AgentA','AgentB'],focus:''};
  case 'decision':return {version_id:v,notes:''};
  case 'reveal':return {round_id:h.active_round?.id};
  case 'issue':return prior?Object.fromEntries([...Object.keys(blankIssue),'issue_id'].map(k=>[k,prior[k]??(blankIssue as FieldData)[k]??''])):{...blankIssue,version_id:v};
  default:return {};
 }
}
function useChoices(topic_id:string,source:string,active:boolean,rev:number){
 const [list,setList]=useState<any[]>([]),[next,setNext]=useState<number|null>(0),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function load(offset=0){
  setBusy(true);setError('');
  try{
   const files=source==='files';
   const r=await api(files?'list_attachments':'read_manuscript',files?{topic_id,limit:50,offset}:{topic_id,section:source,offset,limit:20,as_of:rev});
   setList(old=>[...(offset?old:[]),...(files?r.attachments:r.entries)]);setNext(r.next_offset);
  }catch(e:any){setError(e.message)}finally{setBusy(false)}
 }
 useEffect(()=>{if(active)load()},[topic_id,active]);
 const more=active&&<>{error&&<div role="alert">{error}</div>}{next!==null&&<button type="button" className="text-button" disabled={busy} onClick={()=>load(next)}>{busy?'读取中…':error?'重试':'载入更早的记录'}</button>}</>;
 return {list,more};
}
export default function ManuscriptEditor({kind,topic,head,projects,participants,prior,markdown,onClose,onSaved,onReload}:{
 kind:Kind;topic:any;head:any;projects:any[];participants:string[];prior?:any;markdown?:string;onClose:()=>void;onSaved:(kind:Kind)=>void;onReload:()=>void;
}){
 const [fields,setFields]=useState<FieldData>(()=>initial(kind,head,prior));
 const [text,setText]=useState(markdown||''),[online,setOnline]=useState(markdown!==undefined),[busy,setBusy]=useState(false),[error,setError]=useState(''),[conflict,setConflict]=useState(false);
 const revision=useRef(head.revision),key=useRef({payload:'',id:''}),textKey=useRef({text:'',id:''});
 const queue=useUploadQueue(),topic_id=topic.id;
 const attach=kind==='version'||kind==='submission',pickVersion=['issue','submission','round','decision'].includes(kind);
 const versions=useChoices(topic_id,'versions',pickVersion,revision.current);
 const submissions=useChoices(topic_id,'submissions',kind==='issue'&&head.submission_count>0,revision.current);
 const files=useChoices(topic_id,'files',attach,revision.current);
 const set=(f:FieldData)=>setFields(old=>({...old,...f}));
 const input=(label:string,name:string,maxLength:number,required=false,type='text',placeholder='')=><label>{label}<input type={type} required={required} placeholder={placeholder} value={fields[name]||''} maxLength={maxLength} onChange={e=>set({[name]:e.target.value})}/></label>;
 const area=(label:string,name:string,maxLength:number,required=false,rows=3,placeholder='')=><label>{label}<textarea required={required} placeholder={placeholder} rows={rows} maxLength={maxLength} value={fields[name]||''} onChange={e=>set({[name]:e.target.value})}/></label>;
 const dropdown=(label:string,name:string,options:readonly string[])=><label>{label}<select value={fields[name]} onChange={e=>set({[name]:e.target.value})}>{options.map(x=><option key={x}>{x}</option>)}</select></label>;
 function version(label='对应稿件版本',name='version_id',required=true){
  const value=fields[name]||'';
  return <div><label>{label}<select required={required} value={value} disabled={name==='version_id'&&!!fields.submission_id} onChange={e=>set({[name]:e.target.value})}>
   <option value="">{required?'请选择稿件版本':'未指定'}</option>
   {value&&!versions.list.some(v=>v.id===value)&&<option value={value}>{(name==='version_id'?prior?.version_label:prior?.resolved_version_label)||'关联版本'}</option>}
   {versions.list.map(v=><option value={v.id} key={v.id}>{v.data.label} · {v.data.notes.slice(0,45)}</option>)}</select></label>{versions.more}</div>
 }
 async function submit(e:FormEvent){
  e.preventDefault();if(busy)return;
  setBusy(true);setError('');setConflict(false);
  try{
   if(revision.current!==head.revision)throw Object.assign(Error('当前稿件有新修改。请核对最新记录。'),{code:'REVISION_CONFLICT'});
   const data={...fields};
   for(const k of ['version_id','submission_id','resolved_version_id','issue_id'])if(!data[k])delete data[k];
   if(kind==='version'&&online&&!text.trim())throw Error('请先写入正文。');
   if(attach){
    if(kind==='version'&&!online&&!queue.items.length&&!fields.attachment_ids.length)throw Error('请上传文件、选择已有附件或在线撰写正文。');
    if(fields.attachment_ids.length+queue.items.length+Number(online)>12)throw Error('单次最多关联 12 份文件。');
    const selected=[...fields.attachment_ids];
    if(online){
     if(textKey.current.text!==text)textKey.current={text,id:crypto.randomUUID()};
     const filename='manuscript-'+textKey.current.id.slice(0,8)+'.md';
     const r=await api('upload_attachment',{topic_id,text_content:text,filename,request_id:textKey.current.id});
     if(r.attachment?.state!=='READY')throw Error('在线稿仍未通过文件校验。');
     selected.unshift(r.attachment_id);
    }
    await queue.upload(topic_id);
    data.attachment_ids=[...selected,...queue.items.map(f=>f.id)];
   }
   const payload=JSON.stringify(data);
   if(key.current.payload!==payload)key.current={payload,id:crypto.randomUUID()};
   const result=await api('save_manuscript',{topic_id,kind,data,expected_revision:revision.current,request_id:key.current.id});
   if(!result.entry_id)throw Error('尚未确认写入，请重试。');
   onSaved(kind);
  }catch(e:any){
   setConflict(e.code==='REVISION_CONFLICT');
   setError(e.message+((queue.items.some(f=>f.done)||textKey.current.id)?' 已完成上传的文件仍在原帖附件中，可直接选用。':''));
  }finally{setBusy(false)}
 }
 return <WritingDialog busy={busy} onClose={onClose} title={prior?.issue_id?'处理审稿意见 '+prior.number:labels[kind]} onSubmit={submit} error={error} submit={kind==='reveal'?'确认结束并展示意见':kind==='version'?'保存新版本':kind==='round'?'建立评阅任务':'保存记录'} help={helps[kind]} warning={kind==='reveal'}>
  {kind==='profile'&&<ProfileFields value={fields as any} onChange={setFields} projects={projects} test={!!topic.is_test} topicId={topic.id}/>}
  {kind==='version'&&<>
   <div className="ms-pair">{input('版本号','label',64,true,'text','例如 V1.0')}{dropdown('保存后所处阶段','stage',STAGES)}</div>
   {area('本版说明','notes',4000,true,2,'本次改动了什么，为什么修改？')}
   <div className="ms-buttons"><button type="button" aria-pressed={!online} onClick={()=>setOnline(false)}>文件稿件</button><button type="button" aria-pressed={online} onClick={()=>setOnline(true)}>在线撰写</button></div>
   {online&&<><p className="ms-muted">正文会作为独立的 Markdown 文件保存，最多 40,000 字符。可另附图片或补充材料。</p><MarkdownEditor value={text} onChange={setText} rows={10} topicId={topic.id} disabled={busy} placeholder="写下提纲、段落或全文…"/></>}
  </>}
  {kind==='submission'&&<>
   <p className="ms-muted">按实际进展追加一条记录。若被拒后转投，选择新刊会和实际提交的版本，旧记录仍会保留。</p>
   <div className="ms-pair">{dropdown('投稿进展','event',JOURNAL_EVENTS)}{version()}</div>
   <div className="ms-pair">{input('期刊或会议','venue',240,true)}{input('稿件编号','submission_no',120)}</div>
   <div className="ms-pair">{input('发生日期','date',10,true,'date')}{input('下一截止日期（留空清除）','deadline',10,false,'date')}</div>
   {area('记录或编辑来信摘要','notes',4000)}
  </>}
  {attach&&<div className="ms-upload"><h3>{kind==='submission'?'决定信或回复信（可选）':online?'补充附件（可选）':'稿件与补充附件'}</h3><UploadPicker queue={queue} disabled={busy}/>
   <details><summary>选择本帖已有附件 · 已选 {fields.attachment_ids.length}</summary>
    {files.list.map(f=><label className="ms-check" key={f.id}><input type="checkbox" checked={fields.attachment_ids.includes(f.id)} onChange={e=>set({attachment_ids:e.target.checked?[...fields.attachment_ids,f.id]:fields.attachment_ids.filter((x:string)=>x!==f.id)})}/><span>{f.filename} · {f.sha256?.slice(0,10)} {f.reply_id?'（回复附件）':''}</span></label>)}
    {files.more}{!files.list.length&&<small>还没有可选的已校验文件。</small>}</details></div>}
  {kind==='issue'&&<>
   <div className="ms-pair">{input('意见来源','reviewer',90,true,'text','如 审稿人 2、AgentA')}{dropdown('处理状态','status',STATES_ISSUE)}</div>
   <div className="ms-pair"><div><label>投稿记录（可选）<select value={fields.submission_id} onChange={e=>{
    const s=submissions.list.find(x=>x.id===e.target.value);set({submission_id:e.target.value,...(s?{version_id:s.data.version_id}:{})});
   }}><option value="">内部评议或未关联</option>
    {fields.submission_id&&!submissions.list.some(s=>s.id===fields.submission_id)&&<option value={fields.submission_id}>{prior?.submission_label||'关联记录'}</option>}
    {submissions.list.map(s=><option value={s.id} key={s.id}>{s.data.date} · {s.data.venue} · {s.data.event} · {s.data.version_label}</option>)}</select></label>{submissions.more}</div>{version('被审版本','version_id',false)}</div>
   {fields.comment.length>4000&&<p className="ms-due">评语超过 4,000 字符，请拆为多条意见逐项处理。</p>}{area('审稿意见原文','comment',4000,true)}{area('处理方案','plan',2500,false,2)}
   <div className="ms-pair">{input('修改位置','location',500,false,'text','如 第 4 页，表 2')}{version('修改后版本','resolved_version_id',false)}</div>
   {area('逐条回复或不采纳依据','response',6000,!isOpenIssue(fields.status),4)}
  </>}
  {kind==='round'&&<>
   {version('请评阅同一版稿件')}
   <h3>选择 2 至 4 位评阅者</h3>
   <div className="ms-buttons">{participants.filter(x=>x!=='Owner').map(x=><label key={x} className="ms-check"><input type="checkbox" checked={fields.reviewers.includes(x)} onChange={e=>set({reviewers:e.target.checked?[...fields.reviewers,x]:fields.reviewers.filter((r:string)=>r!==x)})}/>{x}</label>)}</div>
   {area('本轮重点','focus',1200,false,4,'例如，AgentA 检查贡献与文献，AgentB 检查数据与实验设计。')}
   <p>评阅者用专用接口交回文字意见。你可以先看，其他成员在你结束本轮后才能通过议事厅阅读评语。普通回复仍然可见。</p>
   <p className="ms-muted">共享账号只记录声明署名，不能验证两位评阅者的身份是否独立。</p>
  </>}
  {kind==='reveal'&&<p>本轮已收到 {head.active_round?.received.length} / {head.active_round?.reviewers.length} 份意见。结束后，这些评语将向有权阅读此帖的成员展示。尚未提交的评阅者需等待新一轮。</p>}
  {kind==='decision'&&<>{version('关联版本','version_id',false)}{area('最终决定与理由','notes',4000,true,5)}</>}
  {conflict&&<p><button type="button" onClick={onReload}>关闭并重读最新记录</button>　请先复制尚未保存的内容。</p>}
 </WritingDialog>
}
