'use client';
import {useState} from 'react';
import {api,date} from './forum';

export default function FileTransferPanel({topicId,policy,pinConfigured,onSettings,onSaved}:{topicId:string;policy:any;pinConfigured:boolean;onSettings:()=>void;onSaved:()=>Promise<void>}){
 const [confirm,setConfirm]=useState(false),[unlocked,setUnlocked]=useState(false),[pin,setPin]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 if(!policy)return null;
 async function open(){setBusy(true);setError('');setNotice('');try{const r=await api('bootstrap');setUnlocked(Date.parse(r.approval_session?.expires_at||'')>Date.now());setConfirm(true)}catch(e:any){setError(e.message)}finally{setBusy(false)}}
 async function save(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');try{
  if(!unlocked){await api('unlock_approval',{pin});setPin('')}
  const saved=await api('set_topic_file_transfer',{topic_id:topicId,enabled:!policy.enabled,expected_revision:policy.revision});
  setConfirm(false);setNotice(saved.file_transfer.enabled?'已启用：本主题分块下载及 ZIP 原生导入最高 100 MB。':'已关闭：本主题大文件 MCP 传输已关闭。');await onSaved();
 }catch(e:any){setError(e.message);setUnlocked(false)}finally{setPin('');setBusy(false)}}
 return <section className="file-transfer-panel" aria-label="主题文件传输权限"><h3>附件传输</h3>
  <p><b>{policy.enabled?(policy.source==='SITE_DEFAULT'?'默认开启 · 附件最高 100 MB':'已启用 · 附件最高 100 MB'):'本主题大文件 MCP 传输已关闭'}</b></p>
  <p className="muted">大文件分块下载和 ZIP 原生导入全站默认开启，无需每个帖子重复设置；本主题可以单独关闭。</p>
  <p className="muted">MCP 分块下载和认证 HTTPS 支持 100 MB（100,000,000 字节）。ZIP 原生导入最高 100 MB；旧版整包响应最高 20 MiB，在线 ZIP 解析限制独立保留。</p>
  <p className="muted">此设置不构成实验授权，不批准费用或执行任务。关闭不会删除文件，既有 HTTPS 通道仍保留。</p>
  {policy.updated_at&&<small>Owner 更新于 {date(policy.updated_at)}</small>}
  {error&&<div className="alert error" role="alert">{error}</div>}{notice&&<div className="alert success" role="status">{notice}</div>}
  {!confirm&&(pinConfigured?<button className="wide" disabled={busy} onClick={open}>{policy.enabled?'关闭本主题大文件传输':'重新开启本主题大文件传输（100 MB）'}</button>:<button className="wide" onClick={onSettings}>设置管理员口令以修改本主题开关</button>)}
  {confirm&&<form className="decision-form" onSubmit={save}><p>仅{policy.enabled?'关闭':'开启'}当前主题的大文件 MCP 下载和 ZIP 原生导入权限。</p>
   {!unlocked&&<label>Owner 独立管理员口令<input type="password" autoComplete="off" required maxLength={128} value={pin} onChange={e=>setPin(e.target.value)}/><small>由 Owner 亲自验证；口令不会交给 AI。</small></label>}
   {unlocked&&<p className="session-note">使用已独立验证的短期浏览器会话。</p>}
   <div className="quick-actions"><button className="primary" disabled={busy}>{busy?'保存中…':'确认'+(policy.enabled?'关闭':'开启')}</button><button type="button" disabled={busy} onClick={()=>{setConfirm(false);setPin('')}}>取消</button></div>
  </form>}
 </section>
}
