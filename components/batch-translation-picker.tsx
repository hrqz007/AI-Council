'use client';
import {useEffect,useRef,useState} from 'react';
import {api} from '@/lib/forum-client';
import {loadTranslationSelection,partitionTranslationSelection,translationSelectionError,TRANSLATION_SELECTION_LIMITS} from '@/lib/translation-selection';

export default function BatchTranslationPicker({selection,disabled,onAdd,onBusy,onNotice}:{
 selection:any[];disabled:boolean;onAdd:(items:any[])=>void;onBusy:(busy:boolean)=>void;onNotice:(message:string)=>void;
}){
 const [query,setQuery]=useState(''),[searched,setSearched]=useState(''),[papers,setPapers]=useState<any[]>([]),
  [total,setTotal]=useState(0),[offset,setOffset]=useState(0),[next,setNext]=useState<number|null>(null),
  [checked,setChecked]=useState<Record<string,any>>({}),[loading,setLoading]=useState(false),[error,setError]=useState(''),
  [whole,setWhole]=useState(true),[progress,setProgress]=useState('');
 const sequence=useRef(0);
 async function search(at=0,q=query){
  const seq=++sequence.current;setLoading(true);setError('');
  try{const v=await api('list_papers',{q,offset:at,limit:12,collection:'research'});
   if(seq===sequence.current){setPapers(v.papers);setTotal(v.total);setOffset(at);setNext(v.next_offset);setSearched(q)}
  }catch(e:any){if(seq===sequence.current)setError(e.message)}finally{if(seq===sequence.current)setLoading(false)}
 }
 useEffect(()=>{void search(0,'');return()=>{sequence.current++}},[]);
 const selected=new Set(selection.map(s=>s.paper_id)),pending=Object.values(checked).filter(p=>!selected.has(p.id)),
  available=papers.filter(p=>!selected.has(p.id)),allChecked=available.length>0&&available.every(p=>checked[p.id]),
  overLimit=selection.length+pending.length>TRANSLATION_SELECTION_LIMITS.papers;
 function togglePage(){setChecked(old=>{const value={...old};for(const p of available){if(allChecked)delete value[p.id];else value[p.id]=p}return value})}
 async function add(){
  if(overLimit||!pending.length)return;
  onBusy(true);setError('');onNotice('');const loaded:any[]=[],failed:string[]=[];
  try{
   // Bound source reads to one paper at a time; preserve successes if another
   // paper has no PDF, an unreadable source, or a stale version.
   for(const [i,p] of pending.entries()){
    setProgress('正在读取 '+(i+1)+' / '+pending.length+' 篇原文信息…');
    try{loaded.push(await loadTranslationSelection(p,api,whole))}
    catch(e:any){failed.push((p.metadata?.title_zh||p.metadata?.title||p.id)+'：'+translationSelectionError(e));
     if(e.code==='DATABASE_BUSY'||e.status===401||e.status===403){if(i+1<pending.length)failed.push('后续 '+(pending.length-i-1)+' 篇保留勾选，待恢复后重新加入。');break}}
   }
   const {added,deferred,pages}=partitionTranslationSelection(selection,loaded);
   onAdd(added);setChecked(old=>Object.fromEntries(Object.entries(old).filter(([id])=>!added.some(s=>s.paper_id===id))));
   const messages=[];
   if(deferred.length)messages.push('本批已选 '+(selection.length+added.length)+' 篇、'+pages+' 页。以下 '+deferred.length+' 篇加入后会超过单批上限，已保留勾选，请另建下一批：\n'+deferred.map(s=>s.title+'（'+(s.to-s.from+1)+' 页）').join('\n'));
   if(failed.length)messages.push('以下论文未加入：\n'+failed.join('\n'));
   setError(messages.join('\n\n'));
   onNotice('已加入 '+added.length+' 篇'+(whole?'全文':'的第 1 页')+'，本批合计 '+pages+' 页，尚未提交翻译。'+(deferred.length?'另有 '+deferred.length+' 篇保留勾选，供下一批处理。':'')+(failed.length?'有读取失败项，可重试。':''));
  }finally{setProgress('');onBusy(false)}
 }
 return <section className="oa-batch-picker" aria-label="批量选择论文">
  <form className="oa-search" onSubmit={e=>{e.preventDefault();void search()}}><input aria-label="搜索已有论文" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索标题、关键词或已有译文"/><button disabled={disabled||loading}>查找</button></form>
  <div className="oa-pick-toolbar"><label className="oa-check"><input type="checkbox" checked={allChecked} disabled={disabled||loading||!available.length} onChange={togglePage}/>本页全选</label><span>共 {total} 篇 · 已勾选 {pending.length} 篇</span><button disabled={disabled||!pending.length} onClick={()=>setChecked({})}>清除勾选</button></div>
  <p className="muted">勾选会跨搜索和翻页保留；“本页全选”只选择当前页。全文合计超过 200 页时，能放入本批的论文先加入，其余保留勾选供下一批处理。</p>
  {loading?<p role="status">正在读取论文列表…</p>:papers.length?papers.map(p=>{
   const title=p.metadata?.title_zh||p.metadata?.title||p.id;
   return <label className={'oa-pick-row'+(selected.has(p.id)?' is-added':'')} key={p.id}>
    <input type="checkbox" aria-label={'选择 '+title} checked={selected.has(p.id)||!!checked[p.id]} disabled={disabled||selected.has(p.id)} onChange={e=>setChecked(old=>{const copy={...old};if(e.target.checked)copy[p.id]=p;else delete copy[p.id];return copy})}/>
    <span><strong>{title}</strong>{p.metadata?.title_zh&&<small>{p.metadata.title}</small>}</span><small>{selected.has(p.id)?'已加入':p.primary_pdf_id?'主 PDF 已登记':'加入时核对 PDF'}</small>
   </label>;
  }):<p className="empty">没有找到匹配的论文。</p>}
  <div className="oa-pick-toolbar"><span>{total?offset+1:0}–{Math.min(offset+papers.length,total)} / {total}</span><div className="edit-actions"><button disabled={disabled||loading||offset===0} onClick={()=>search(Math.max(0,offset-12),searched)}>上一页</button><button disabled={disabled||loading||next===null} onClick={()=>search(next!,searched)}>下一页</button></div></div>
  <div className="oa-pick-footer"><label className="oa-check"><input type="checkbox" checked={whole} disabled={disabled} onChange={e=>setWhole(e.target.checked)}/>加入时选择全文（免费读取页数）</label><button className="primary" disabled={disabled||!pending.length||overLimit} onClick={add}>加入已勾选（{pending.length}）</button></div>
  {overLimit&&<p className="alert" role="alert">本批最多 20 篇，已加入 {selection.length} 篇，请减少勾选。</p>}
  {progress&&<p role="status">{progress}</p>}{error&&<p className="alert" role="alert" style={{whiteSpace:'pre-wrap'}}>{error}</p>}
 </section>;
}
