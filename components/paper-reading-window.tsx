'use client';
import {useEffect,useState} from 'react';
import {ArrowLeft,BookOpen,ArrowUpRight} from 'lucide-react';
import {api} from '@/lib/forum-client';
import TranslationReading from './translation-reading';
import AutoPaperTranslation from './auto-paper-translation';

export default function PaperReadingWindow(){
 const [paper,setPaper]=useState<any>(null),[files,setFiles]=useState<any[]>([]),[jobs,setJobs]=useState<any[]>([]),[jobId,setJobId]=useState(''),[error,setError]=useState(''),[loaded,setLoaded]=useState(false);
 useEffect(()=>{let live=true;const q=new URLSearchParams(location.search),id=q.get('paper');if(!id){setError('缺少论文 ID，请从论文的“全文英译中”页面打开阅读窗口。');setLoaded(true);return}
  Promise.all([api('read_paper',{paper_id:id}),api('translation_list',{paper_id:id})]).then(([p,t])=>{if(!live)return;setPaper(p.paper);setFiles(p.files);setJobs(t.jobs);setJobId(t.jobs.find((j:any)=>j.id===q.get('job'))?.id||t.jobs.find((j:any)=>j.file_id===p.paper.primary_pdf_id)?.id||t.jobs[0]?.id||'');document.title=(p.paper.metadata.title_zh||p.paper.metadata.title)+' · 对照阅读'}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoaded(true)});return()=>{live=false};
 },[]);
 const back=paper?'/?'+new URLSearchParams({paper:paper.id,tab:'chinese'}):'/?view=papers';
 function evidence(id:string,page:number){const href='/?'+new URLSearchParams({paper:paper.id,tab:'pdf',file:id,page:String(page)});window.open(href,'_blank','noopener,noreferrer')}
 return <main className="paper-reading-window"><a className="reader-skip" href="#reading-content">跳转阅读内容</a><header className="reading-window-bar"><a href={back}><ArrowLeft size={16}/>返回论文</a><span><BookOpen size={16}/>Owner · 论文阅读</span><a href={back} target="_blank" rel="noopener noreferrer">翻译进度与管理 <ArrowUpRight size={14}/></a></header>
  <div className="reading-window-title">{paper?<><h1>{paper.metadata.title_zh||paper.metadata.title}</h1>{paper.metadata.title_zh&&<p lang="en">{paper.metadata.title}</p>}<div className="reading-byline">{paper.metadata.authors?.join(' · ')}{paper.metadata.year?' · '+paper.metadata.year:''}</div>{jobs.length>1&&<label className="reader-version-picker">译稿与来源版本<select value={jobId} onChange={e=>{setJobId(e.target.value);const q=new URLSearchParams(location.search);q.set('job',e.target.value);q.delete('page');history.replaceState(null,'','/reader?'+q)}}>{jobs.map(j=><option key={j.id} value={j.id}>{files.find(f=>f.id===j.file_id)?.display_name||files.find(f=>f.id===j.file_id)?.filename||j.file_id} · 已保存 {j.completed}/{j.total_chunks} 段</option>)}</select></label>}</>:<h1>{loaded?'暂时无法打开译文':'正在打开阅读窗口…'}</h1>}{error&&<p className="alert error" role="alert">{error}</p>}</div>
  <div id="reading-content">{paper&&jobId?<TranslationReading key={jobId} standalone paper={paper} files={files} jobId={jobId} onEvidence={evidence}/>:loaded&&!error&&<div className="reader-empty"><h2>尚无可阅读的对照译文</h2>{paper&&<AutoPaperTranslation compact paperId={paper.id}/>}<a href={back}>前往全文英译中 →</a></div>}</div>
 </main>;
}
