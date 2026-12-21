'use client';
import {useEffect,useRef,useState,type ReactNode,type CSSProperties} from 'react';
import {api} from '../lib/forum-client';
import {cleanText,sentenceContext,selectionOffset} from '../lib/learning-context';
import {lookupPronunciation} from '../lib/pronunciation-client';
import {ContextSentence,Pronunciation} from './learning-details';
import Markdown from './markdown';
import Resizer from './resizer';
type Pick={text:string;context:string;zh:string;page:number;ipa:string;ipa_source:string};
export default function ReadingWorkspace({paper,file,jobId,page,children}:{paper:any;file:any;jobId:string;page:number;children:ReactNode}){
 const [enabled,setEnabled]=useState(false),[width,setWidth]=useState(320),[pick,setPick]=useState<Pick|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[failed,setFailed]=useState(false),[note,setNote]=useState(''),[tags,setTags]=useState('');const [quote,setQuote]=useState<any>(null);const content=useRef<HTMLDivElement>(null),active=useRef(false);
 useEffect(()=>{try{setEnabled(localStorage.getItem('owner.selection.v1')==='true');const n=Number(localStorage.getItem('owner.reading-aside.v1'));if(n>=260&&n<=520)setWidth(n)}catch{}},[]);
 useEffect(()=>{if(!active.current){setPick(null);setNotice('');setFailed(false)}},[page,jobId]);
 function capture(){if(!enabled||active.current)return;const selection=window.getSelection();if(!selection||selection.isCollapsed||!selection.rangeCount)return;const range=selection.getRangeAt(0);if(!content.current?.contains(range.startContainer)||!content.current.contains(range.endContainer))return;const text=cleanText(selection.toString());if(!text||text.length>4000)return;
 const element=range.startContainer.nodeType===1?range.startContainer as Element:range.startContainer.parentElement,source=element?.closest<HTMLElement>('[data-source-context],.reader-source'),raw=source?.dataset.sourceContext||source?.textContent||text,offset=source?selectionOffset(source,range,raw):0;
 setQuote(null);setPick({text,context:sentenceContext(raw,text,offset),zh:'',page,ipa:'',ipa_source:''});setNotice('');setFailed(false);setNote('');setTags('');
 }
 async function work(fn:()=>Promise<void>){if(active.current)return;active.current=true;setBusy(true);setNotice('');try{await fn()}catch(e:any){setNotice(e.message)}finally{active.current=false;setBusy(false)}}
 async function translate(){if(!pick||!file)return;const selected=pick;await work(async()=>{
  if(!quote){const created=await api('openai_translation_create',{request_id:crypto.randomUUID(),mode:'IMMEDIATE',model:'gpt-6-luna',glossary:[],selections:[{paper_id:paper.id,file_id:file.id,sha256:file.sha256,from:selected.page,to:selected.page,selection_text:selected.text}]});const prepared=await api('openai_translation_prepare',{run_id:created.run.id});setQuote(prepared);setNotice('尚未调用模型。请核对下面费用，再确认发送所选原文给 OpenAI。');return}
  const id=quote.run.id;await api('openai_translation_confirm',{run_id:id,quote_hash:quote.run.quote_hash,budget_usd:Math.max(.00001,quote.run.quote.reservation_usd),consent:true});const r=await api('openai_translation_advance',{run_id:id});setQuote(r);const translated=r.segments.find((x:any)=>x.state==='DONE');if(translated){setPick({...selected,zh:translated.zh});setFailed(false);setNotice('所选译文已另存，可加入词句库')}else{setNotice('译文未确认成功：'+(r.run.error_code||r.segments[0]?.error_code||r.run.state)+'。原任务保留，请在翻译工作台查看。');setFailed(true)}
 })}

 async function save(kind:'word'|'sentence'|'note',bookmark=false){const selected=bookmark?{text:'第 '+page+' 页书签',context:'',zh:'',page,ipa:'',ipa_source:''}:pick;if(!selected)return;await work(async()=>{
  const pronunciation=kind==='word'?await lookupPronunciation(selected.text):null;
  const d={english:selected.text,zh:selected.zh,context:selected.context,context_zh:selected.context===selected.text?selected.zh:'',ipa:pronunciation?.ipa||'',ipa_source:pronunciation?.source||'',note,tags,paper_id:paper.id,file_id:file?.id||'',source_sha256:file?.sha256||'',title:paper.metadata?.title_zh||paper.metadata?.title||paper.title||'论文',page:selected.page,job_id:jobId};
  let r=await api('learning_save',{kind,data:d});if(r.reused){setNotice(r.entry.deleted?'此条已在归档库中，可从词句库恢复':'此条已经收藏，已保留原来的笔记和复习记录');return}
  setNotice('已保存到'+(kind==='word'?'单词本':kind==='sentence'?'长难句库':'阅读笔记'));
  // Saving a vocabulary item never initiates a paid translation.

 })}
 return <div className="reading-workspace"><div className="selection-controls"><button aria-pressed={enabled} onClick={()=>{const v=!enabled;setEnabled(v);try{localStorage.setItem('owner.selection.v1',String(v))}catch{}}}>划词翻译：{enabled?'开':'关'}</button><span>{enabled?'选中原文，再点击翻译或收藏':'可自由选字和复制；开启后使用词句工具'}</span><button disabled={busy||!file} onClick={()=>save('note',true)}>收藏本页书签</button><a href="/?view=words" target="_blank" rel="noopener noreferrer">词句库 ↗</a></div>
 <div className={'reading-workspace-grid '+(enabled?'with-tools':'')} style={{'--reading-aside':width+'px'} as CSSProperties}><div ref={content} onPointerUp={capture} onKeyUp={capture} className="reading-workspace-content">{children}</div>
 {enabled&&<aside className="selection-panel"><Resizer reverse label="调整划词侧栏宽度" value={width} min={260} max={520} disabled={busy} onChange={setWidth} onCommit={n=>{try{localStorage.setItem('owner.reading-aside.v1',String(n))}catch{}}}/><h3>词句工具</h3>{pick?<><p className="selected-english">{pick.text}</p><small>PDF 第 {pick.page} 页 · 所在句子</small><ContextSentence context={pick.context} target={pick.text}/>{pick.text.length<80&&<Pronunciation word={pick.text}/>}{quote&&<p className="alert">gpt-6-luna · 预计 ${quote.run.quote?.estimated_usd?.toFixed(5)}，本次最多预留 ${quote.run.quote?.reservation_usd?.toFixed(5)}。将选定原文与必要上下文发送至 OpenAI。<a href={'/translation-workbench?translation_run='+quote.run.id} target="_blank" rel="noreferrer">任务详情</a></p>}<div className="learning-actions"><button className="primary" disabled={busy||!!quote&&quote.run.state!=='QUOTED'} onClick={translate}>{busy?'处理中…':quote?.run.state==='QUOTED'?'确认费用并发送到 OpenAI':quote?'查看原任务状态':'估算所选文字翻译费用'}</button><button onClick={()=>work(async()=>{await navigator.clipboard.writeText(pick.text);setNotice('已复制')})} disabled={busy}>复制</button></div>{pick.zh&&<Markdown body={pick.zh}/>}<label>标签<input value={tags} disabled={busy} onChange={e=>setTags(e.target.value)} placeholder="如：方法、引言、写作"/></label><label>我的笔记<textarea value={note} disabled={busy} onChange={e=>setNote(e.target.value)} rows={3}/></label><div className="learning-actions"><button disabled={busy||pick.text.length>150} onClick={()=>save('word')}>加入单词本</button><button disabled={busy} onClick={()=>save('sentence')}>加入长难句库</button><button disabled={busy} onClick={()=>save('note')}>保存笔记</button></div><small>收藏不调用付费API。需要句子译文时选中完整句子，先估费、确认翻译后再收藏。</small></>:<p className="muted">在原文中选中单词或句子，译文和收藏工具会出现在这里。</p>}{busy&&<progress aria-label="词句处理进度"/>}{notice&&<p role="status" className="learning-notice">{notice}</p>}</aside>}</div>{!enabled&&notice&&<p role="status" className="learning-notice">{notice}</p>}
 </div>;
}
