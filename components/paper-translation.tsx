'use client';
import {useEffect,useState} from 'react';
import {api,date} from '@/lib/forum-client';
import TranslationUpload from './translation-upload';
import TranslationReading,{readerUrl} from './translation-reading';
import {PaperDocuments} from './paper-documents';
import OpenaiTranslationWorkspace from './openai-translation-workspace';
export default function PaperTranslation({paper,files,onEvidence}:{paper:any;files:any[];onEvidence:(id:string,page:number)=>void}){
 const [jobs,setJobs]=useState<any[]>([]),[jobId,setJobId]=useState(''),[error,setError]=useState(''),[refresh,setRefresh]=useState(''),[saved,setSaved]=useState(false);
 async function load(){const r=await api('translation_list',{paper_id:paper.id});setJobs(r.jobs);setJobId(id=>r.jobs.some((j:any)=>j.id===id)?id:r.jobs[0]?.id||'')}
 useEffect(()=>{load().catch(e=>setError(e.message));setSaved(!!new URLSearchParams(location.search).get('document'))},[paper.id]);
 function updated(id:string){setJobId(id);setRefresh(String(Date.now()));load().catch(e=>setError(e.message))}
 const job=jobs.find(x=>x.id===jobId);
 return <section className="paper-translation"><OpenaiTranslationWorkspace key={paper.id} paper={paper} files={files} onReady={updated}/><TranslationUpload paper={paper} files={files} onSaved={updated}/><div className="section-heading"><h2>已保存的对照译文</h2><a href="/translation-workbench" target="_blank" rel="noreferrer">独立翻译工作台 ↗</a></div>{error&&<p className="alert">{error}</p>}{jobs.length>0?<><label>译文版本<select value={jobId} onChange={e=>setJobId(e.target.value)}>{jobs.map(j=><option key={j.id} value={j.id}>{j.translation_mode==='UPLOADED'?'Agent上传':j.model} · {j.openai_info?.mode||'历史版本'} · {date(j.created_at)} · {j.completed}/{j.total_chunks} 段</option>)}</select></label><p>{job?.translation_mode==='UPLOADED'?'Agent自行翻译并上传，API调用0次。':'机器译稿未经人工审校，来源和版本分别保存。'} 阅读和导出不调用付费API。</p><a className="translation-open-reader" href={readerUrl(paper.id,jobId)} target="_blank" rel="noreferrer">新窗口对照阅读 ↗</a>{job&&<div className="translation-progress"><progress max={job.total_chunks||1} value={job.completed}/><p>{job.completed} / {job.total_chunks} 段已保存{job.empty_pages.length?'；无文字层页面：'+job.empty_pages.join('、'):''}</p></div>}<TranslationReading key={jobId} paper={paper} files={files} jobId={jobId} refreshKey={refresh} onEvidence={onEvidence}/></>:<p className="muted">尚无已保存的对照译文。</p>}{saved&&<PaperDocuments paper={paper} kind="TRANSLATION" onEvidence={onEvidence} allowCreate={false} onlySelected/>}</section>
}
