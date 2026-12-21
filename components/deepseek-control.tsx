'use client';
import {useCallback,useEffect,useState} from 'react';
import {Square,Play} from 'lucide-react';
import {api} from '@/lib/forum-client';

export default function DeepSeekControl(){
 const [control,setControl]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const refresh=useCallback(async()=>{try{const r=await api('agent_control');setControl(r.control)}catch{}},[]);
 useEffect(()=>{void refresh();const timer=setInterval(refresh,3000);const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('deepseek-control'):null;
  const receive=(event:MessageEvent)=>{if(event.data==='stopped'||event.data==='enabled'){window.dispatchEvent(new CustomEvent('deepseek-control',{detail:event.data}));void refresh()}};
  channel?.addEventListener('message',receive);window.addEventListener('focus',refresh);return()=>{clearInterval(timer);channel?.close();window.removeEventListener('focus',refresh)};
 },[refresh]);
 async function change(stop:boolean){setBusy(true);setError('');try{const r=await api(stop?'agent_stop_all':'agent_enable');setControl(r.control);const value=stop?'stopped':'enabled';window.dispatchEvent(new CustomEvent('deepseek-control',{detail:value}));if(typeof BroadcastChannel!=='undefined'){const channel=new BroadcastChannel('deepseek-control');channel.postMessage(value);channel.close();}}catch(e:any){setError(e.message)}finally{setBusy(false)}}
 return <div className={'deepseek-global-control '+(control?.stopped?'stopped':'')} aria-label="DeepSeek 全站控制"><div><strong>DeepSeek</strong><span role="status">{!control?'正在读取状态':control.stopped?'已紧急停止':!control.configured||!control.enabled?'尚未启用':control.running?'正在执行 '+control.running+' 个任务':control.ready?'有 '+control.ready+' 个任务等待执行':'已就绪'}</span>{control?.stopped&&<small>{control.in_flight?'正在中止在途请求；已禁止后续调用与回复发布。':'重新启用后，旧任务需手动继续。'}</small>}</div><div className="deepseek-control-actions">{control?.stopped?<button type="button" disabled={busy} onClick={()=>change(false)}><Play size={16}/>重新启用 DeepSeek</button>:<button type="button" className="deepseek-emergency-button" disabled={busy} onClick={()=>change(true)}><Square size={16} fill="currentColor"/>{busy?'正在停止…':'紧急停止 DeepSeek'}</button>}{error&&<span className="deepseek-control-error" role="alert">{error}</span>}</div></div>;
}
