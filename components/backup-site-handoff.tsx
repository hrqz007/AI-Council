'use client';
import {useEffect,useRef,useState} from 'react';
import {api} from './forum';

export default function BackupSiteHandoff({ready}:{ready:boolean}){
 const [pin,setPin]=useState(''),[secret,setSecret]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const generation=useRef(0);
 useEffect(()=>{
  const clear=()=>{generation.current++;setPin('');setSecret('')};
  const hidden=()=>{if(document.hidden)clear()};
  window.addEventListener('blur',clear);window.addEventListener('pagehide',clear);document.addEventListener('visibilitychange',hidden);
  return ()=>{generation.current++;window.removeEventListener('blur',clear);window.removeEventListener('pagehide',clear);document.removeEventListener('visibilitychange',hidden)};
 },[]);
 useEffect(()=>{if(!secret)return;const timer=window.setTimeout(()=>{setSecret('');setMessage('页面中的凭据已清除；如尚未复制，可重新解锁读取。')},60000);return ()=>window.clearTimeout(timer)},[secret]);
 async function prepare(e:React.FormEvent){
  e.preventDefault();const id=++generation.current;setBusy(true);setSecret('');setMessage('');setError('');
  try{
   const b=await api('bootstrap');if(!b.pin_configured)throw Error('请先设置现有管理员口令');
   if(!(Date.parse(b.approval_session?.expires_at||'')>Date.now()))await api('unlock_approval',{pin});
   setPin('');if(id!==generation.current||document.hidden)return;
   const r=await api('prepare_backup_site_access_handoff',{});
   if(id===generation.current&&!document.hidden){setSecret(r.token);setMessage('已解锁。只复制到 Codex Cloud 的 Network secret Value 字段；现有备份令牌没有变更。')}
  }catch(e:any){if(id===generation.current)setError(e.message)}finally{setPin('');setBusy(false)}
 }
 async function copy(){
  try{await navigator.clipboard.writeText(secret);setSecret('');setMessage('已复制并清除页面值。现在直接粘贴到 Codex Cloud 的秘密配置 Value 字段，然后保存。剪贴板不由网页自动清除。')}
  catch{setError('剪贴板不可用，可选中密码框复制，然后点击“清除页面值”。')}
 }
 return <div className="secret-panel" aria-label="Codex Cloud 站点访问凭据交接"><h3>交接站点访问凭据到 Codex Cloud</h3>
 <p>保留现有 <code>FORUM_BACKUP_TOKEN</code>。这里只交接外层站点访问凭据，不签发或替换备份令牌。</p>
 <ol><li>在 Codex Cloud 对应环境添加 <b>Network secret</b>，Key 为 <code>FORUM_SITE_ACCESS_TOKEN</code>。</li><li>Allowed domains 只填写 当前私有站点的完整主机名。在此解锁后，直接复制到秘密配置的 Value 字段。</li><li>保存、Republish 环境，并开启新任务。已有任务不会自动取得新配置。</li></ol>
 {!ready?<p className="muted">受控交接入口尚未配置，请联系站点维护者；不要通过聊天发送凭据。</p>:<form onSubmit={prepare} autoComplete="off"><label>Owner 独立管理员口令<input type="password" autoComplete="off" maxLength={128} value={pin} onChange={e=>setPin(e.target.value)} placeholder="已解锁的短期管理会话可留空"/></label><button className="primary" disabled={busy}>{busy?'正在解锁…':'解锁站点访问凭据'}</button></form>}
 {secret&&<><label>FORUM_SITE_ACCESS_TOKEN（仅复制到秘密配置）<input type="password" autoComplete="off" spellCheck={false} readOnly value={secret} onFocus={e=>e.target.select()}/></label><div className="quick-actions"><button type="button" onClick={copy}>复制到剪贴板</button><button type="button" onClick={()=>setSecret('')}>清除页面值</button></div><small>复制成功、切换窗口或 60 秒后清除页面值。不会保存到帖子、浏览器存储或下载包。</small></>}
 {message&&<p role="status">{message}</p>}{error&&<p className="alert error" role="alert">{error}</p>}
 </div>;
}
