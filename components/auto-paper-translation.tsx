'use client';
import {useEffect,useState} from 'react';
import {api,date} from '@/lib/forum-client';

const labels:Record<string,string>={
 QUEUED:'已加入翻译队列',PREPARING:'正在提取正文',QUOTED:'已估费，等待提交',RUNNING:'翻译处理中',
 COMPLETED:'译文已保存',PARTIAL:'译文部分完成',BLOCKED:'需要处理',SUPERSEDED:'主 PDF 已换版',
 EXISTING:'沿用已有译文或任务',FAILED:'翻译失败',CANCELLED:'已取消',CANCELLING:'取消中',EXPIRED:'批次已过期',
 PAUSED:'已暂停',UNKNOWN:'正在核对原批次',SKIPPED_CHINESE:'中文原文，无需翻译',
 NEEDS_OCR:'正文文字不足，需要文字识别',LANGUAGE_REVIEW:'语种待核，尚未提交翻译',
};
const reasons:Record<string,string>={
 FILE_READ_LIMIT:'文件超过当前读取上限',TRANSLATION_EXTRACTION_LIMIT:'PDF 超过文字提取上限',
 TRANSLATION_PAGE_LIMIT:'单篇超过页数上限',TRANSLATION_SEGMENT_LIMIT:'正文超过单个任务的处理上限',
 AUTO_SOURCE_CHANGED:'主 PDF 或论文类别已变更',BATCH_CONCURRENCY_LIMIT:'正在等待翻译批次空位',
 SOURCE_EMPTY:'未提取到正文',PDF_EXTRACTION_FAILED:'PDF 解析失败',BATCH_INPUT_LIMIT:'本批正文超过批输入文件上限',
 OPENAI_NOT_CONFIGURED:'翻译服务待配置',AUTO_TRANSLATION_DISABLED:'新任务提交已暂停',
};
type Job={id:string;state:string;batch_id:string|null;paper_id:string;reader_job_id?:string|null;source_sha256:string;paper_url:string;task_url:string|null;
 title:string;title_zh?:string;error_code?:string;quote?:{estimated_usd:number};encumbered_micro?:number|null};
type Queue={policy:{enabled:boolean;enabled_since:string|null;revision:number};
 activity:{active:number;before_submission:number};paper_source:{sha256:string|null;eligible:boolean}|null;waiting_for_source:number;jobs:Job[];total:number;
 next_offset:number|null;last_tick:{at:string}|null;limitations:{pdf_bytes:number;pages:number;segments:number;characters:number}};

const activeStates=new Set(['QUEUED','PREPARING','QUOTED','RUNNING','UNKNOWN','CANCELLING']);
function BatchStatus({job,enabled}:{job:Job;enabled:boolean}){
 if(!activeStates.has(job.state))return null;
 if(job.batch_id)return <p>OpenAI 已接收批次，可以关闭页面。返回议事厅后，网站会自动查询批次并收取已完成的译文。</p>;
 if(!enabled)return <p>提交已暂停，尚未取得 OpenAI 批次号。</p>;
 return <p>尚未取得 OpenAI 批次号。请在页面显示“已提交”前保持此页可见；若提前关闭，将在下次访问时接续。</p>;
}
function jobLabel(job:Job){
 return job.batch_id&&activeStates.has(job.state)?'已提交 · '+(labels[job.state]||job.state):labels[job.state]||job.state;
}
function JobLinks({job}:{job:Job}){
 return <>{job.reader_job_id&&<a href={'/reader?'+new URLSearchParams({paper:job.paper_id,job:job.reader_job_id})}>阅读对照译文 →</a>}
  {job.task_url&&<a href={job.task_url}>查看翻译任务 →</a>}</>;
}
function PaperStatus({data}:{data:Queue}){
 const source=data.paper_source;
 const job=source?.sha256?data.jobs.find(j=>j.source_sha256===source.sha256):null;
 if(job)return <><strong>{jobLabel(job)}</strong>
  {job.error_code&&<p>{reasons[job.error_code]||job.error_code}</p>}
  <BatchStatus job={job} enabled={data.policy.enabled}/>
  <JobLinks job={job}/></>;
 if(!data.policy.enabled)return <strong>自动翻译已关闭</strong>;
 if(!source?.eligible)return <strong>此论文不在自动翻译范围内</strong>;
 return <strong>{source.sha256?'主 PDF 已就绪，暂无自动任务记录':'等待论文主 PDF'}</strong>;
}

export default function AutoPaperTranslation({compact=false,paperId}:{compact?:boolean;paperId?:string}){
 const [data,setData]=useState<Queue|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),
  [consent,setConsent]=useState(false),[offset,setOffset]=useState(0),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  let pending=false,timer:number|undefined,lastActive=false,lastDelay=10000;
  function clearTimer(){if(timer!==undefined){window.clearTimeout(timer);timer=undefined}}
  function schedule(){
   clearTimer();
   if(lastActive&&!controller.signal.aborted&&document.visibilityState==='visible')timer=window.setTimeout(read,lastDelay);
  }
  async function read(){
   clearTimer();
   if(pending||controller.signal.aborted||document.visibilityState!=='visible')return;
   pending=true;
   try{
    const result:Queue=await api('auto_paper_translation_status',{...(paperId?{paper_id:paperId}:{}),offset,limit:paperId?1:10},controller.signal);
    if(!controller.signal.aborted){
     setData(result);setError('');lastActive=result.activity.active>0;
     lastDelay=result.activity.before_submission>0?10000:30000;
    }
   }catch(e:any){if(!controller.signal.aborted){setError(e.message);lastDelay=30000}}
   finally{pending=false;schedule()}
  }
  function visibilityChange(){if(document.visibilityState==='visible')void read();else clearTimer()}
  void read();
  document.addEventListener('visibilitychange',visibilityChange);
  window.addEventListener('paper-data-changed',read);
  window.addEventListener('online',read);
  return ()=>{controller.abort();clearTimer();document.removeEventListener('visibilitychange',visibilityChange);window.removeEventListener('paper-data-changed',read);window.removeEventListener('online',read)};

 },[paperId,offset,refresh]);
 async function toggle(){
  if(!data)return;
  setBusy(true);setError('');
  try{
   const result=await api('save_auto_paper_translation',{expected_revision:data.policy.revision,enabled:!data.policy.enabled,consent:true});
   setConsent(false);setOffset(0);setData(result);setRefresh(n=>n+1);
  }catch(e:any){setError(e.message)}finally{setBusy(false)}
 }
 const state=data?(data.policy.enabled?'已开启':'已关闭'):'读取中…';
 if(compact)return <aside className="auto-translation-banner" aria-label="自动翻译状态">
  <div><span>{paperId?'本篇自动翻译':'新论文自动翻译'}</span>
   {data&&paperId?<PaperStatus data={data}/>:<strong>{state}</strong>}</div>
  {!paperId&&data&&(data.activity.before_submission>0?<p>{data.activity.before_submission} 个自动任务尚未取得批次号。请保持页面可见，提交后即可关闭。</p>:data.activity.active>0?<p>已提交，可关闭页面。返回议事厅后会自动收取已完成的译文。</p>:<p>{data.policy.enabled?'主 PDF 入库后，网站识别正文语言，为英文论文登记翻译任务。':'上传论文不会自动翻译；在下方选好论文并确认费用后才会提交。'}</p>)}
  {error&&<p className="alert" role="status">{error}</p>}
  {!paperId&&<a href="/?view=settings#automatic-translation">自动翻译设置与历史 →</a>}
 </aside>;
 return <section className="settings-section auto-translation-panel" id="automatic-translation">
  <header className="section-heading"><h2>入库自动翻译</h2><strong className="auto-translation-badge">{state}</strong></header>
  <p>{data&&!data.policy.enabled?'当前已关闭，上传新论文不会创建自动翻译任务。开启后，':'开启后，'}新论文的主 PDF 登记成功后，网站自动创建任务并识别正文语言。英文论文通过 gpt-6-luna 官方 Batch 翻译，中文论文跳过，文字不足或语种不明的论文会显示待处理原因。</p>
  <p>只处理首次启用后入库的正式论文。内部报告、测试资料和补充附件除外。同一篇论文的相同 PDF 复用已有任务，替换主 PDF 后按新版本登记。</p>
  <details><summary>费用、来源与当前限制</summary>
   <p>翻译前先提取原文并估费，再按单篇预留金额自动授权。批输入与原文会发送到网站的 OpenAI 账户，费用按实际处理量记录。开启后无需逐篇确认，全站没有累计消费上限。</p>
   {data&&<p>每份 PDF 最多 {data.limitations.pdf_bytes/1000000} MB（{data.limitations.pdf_bytes.toLocaleString('en-US')} 字节），每个任务最多 {data.limitations.pages} 页、{data.limitations.segments} 段、{data.limitations.characters.toLocaleString('en-US')} 字符。扫描件需先做文字识别。</p>}
   <p>暂停后停止新提交。已提交批次仍可能计费并返回部分结果，如需取消请打开对应任务。任务状态和译文可随时在论文页面查看。</p>
  </details>
  {data&&<>
   <p className="muted">生效范围：{data.policy.enabled_since?'自 '+date(data.policy.enabled_since)+' 起入库':'尚未设定'} · 等待主 PDF {data.waiting_for_source} 篇 · 队列 {data.total} 个版本</p>
   {!data.policy.enabled&&<label className="oa-consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>授权将上述新论文发送到 OpenAI，按各任务的费用预留调用 Luna Batch。</label>}
   <div className="edit-actions"><button className={data.policy.enabled?'':'primary'} disabled={busy||!data.policy.enabled&&!consent} onClick={toggle}>{data.policy.enabled?'暂停入库自动翻译':'开启入库自动翻译'}</button>
    <button disabled={busy} onClick={()=>setRefresh(n=>n+1)}>刷新队列</button></div>
   <p className="muted">{data.policy.enabled?'上传后网站会自动准备正文并提交，请在取得批次号后关页。':'新论文自动翻译已停止；你仍可手动批量选择论文。'} 已提交的批次按原任务保存结果。最近一次处理：{data.last_tick?date(data.last_tick.at):'暂无记录'}。 <a href="/translation-workbench">打开批量翻译 →</a></p>
   <div className="auto-translation-queue">{data.jobs.map(job=><article key={job.id}>
    <a href={job.paper_url}><strong>{job.title_zh||job.title||job.paper_id}</strong></a>
    <span>{jobLabel(job)}</span><BatchStatus job={job} enabled={data.policy.enabled}/>
    {job.error_code&&<p>{reasons[job.error_code]||job.error_code}</p>}
    {job.quote&&<small>预计 ${Number(job.quote.estimated_usd).toFixed(5)}{job.encumbered_micro!=null?' · 原任务费用 / 预留 $'+(job.encumbered_micro/1e6).toFixed(5):''}</small>}
    <JobLinks job={job}/>
   </article>)}{!data.jobs.length&&<p className="muted">暂无自动任务记录。</p>}</div>
   {(offset>0||data.next_offset!==null)&&<div className="edit-actions">
    <button disabled={offset===0||busy} onClick={()=>setOffset(Math.max(0,offset-10))}>上一页</button>
    <button disabled={data.next_offset===null||busy} onClick={()=>data.next_offset!==null&&setOffset(data.next_offset)}>下一页</button></div>}
  </>}
  {error&&<p className="alert" role="status">{error}</p>}
 </section>;
}
