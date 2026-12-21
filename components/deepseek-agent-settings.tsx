'use client';
import {useEffect,useRef,useState} from 'react';
import {Bot} from 'lucide-react';
import {api} from '@/lib/forum-client';
import {agentStep} from '@/lib/deepseek-agent-client';
export default function DeepSeekAgentSettings({onSaved}:{onSaved?:()=>void}){
 const [c,setC]=useState<any>(null),[key,setKey]=useState(''),[pin,setPin]=useState(''),[clear,setClear]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[note,setNote]=useState('');
 const verification=useRef<AbortController|null>(null);
 useEffect(()=>()=>verification.current?.abort(),[]);
 useEffect(()=>{api('agent_config').then(r=>setC(r.config)).catch(e=>setError(e.message))},[]);
 const change=(name:string,value:any)=>setC((old:any)=>({...old,[name]:value}));
 async function save(e:React.FormEvent){e.preventDefault();const verify=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='verify';setBusy(true);setError('');setNote('');try{
  if(!(await api('bootstrap')).approval_session){if(!pin)throw Error('请亲自输入现有管理员口令，保存密钥和模型配置。');await api('unlock_approval',{pin})}
  const r=await api('save_agent_config',{expected_revision:c.revision,enabled:clear?false:c.enabled,...(key.trim()?{api_key:key.trim()}:{}),clear_key:clear,model:c.model,input_price:Number(c.input_price),output_price:Number(c.output_price),max_output_tokens:Number(c.max_output_tokens)});
  setC(r.config);setClear(false);setNote('DeepSeek 配置已保存，身份已登记。保存配置不调用模型；到主题或论文讨论中选择材料即可开始。');onSaved?.();
  if(verify){
   setNote('配置已保存，正在建立系统测试主题…');verification.current=new AbortController();const signal=verification.current.signal;
   const setup=await api('agent_verify_setup',{request_id:crypto.randomUUID()});let run=setup.run;
   setNote('正在验证：选定材料、一次分析与自动回帖（1 次模型请求）');run=await agentStep(run.id,signal);
   if(run.state!=='COMPLETED')throw Error('接入验证停在：'+run.phase+'。'+(run.error||'')+' 可在系统测试区查看已保存内容。');
   if(run.calls!==1||!run.draft.includes(setup.challenge))throw Error('模型已回复，但没有通过材料验证；请查看系统测试记录。');
   setNote('真实接入验证通过：已分析选定测试留言，并以 DeepSeek 独立身份保存正确回复。此次费用估算 $'+run.charged_upper_usd.toFixed(4)+'。测试记录保存在系统测试区。');
   const fresh=await api('agent_config');setC(fresh.config);
  }
 }catch(e:any){setError(e.message)}finally{setKey('');setPin('');setBusy(false)}}
 return <section className="settings-section deepseek-settings" id="deepseek-agent"><h2><Bot size={24}/>DeepSeek · 第四位智能体</h2><p>在议事厅内直接参与讨论。由你指定问题和资料，先预览选定材料，再由模型一次分析并回复。与全文翻译使用独立配置。</p><p className="agent-thinking">思考模式已固定开启 · 最高强度 Max</p>{error&&<p className="alert error" role="alert">{error}</p>}{note&&<p className="alert success" role="status">{note}</p>}{!c?<p>正在读取配置…</p>:<form onSubmit={save}><fieldset className="plain-fieldset" disabled={busy}>
 <div className="form-grid"><label>模型<select value={c.model} onChange={e=>setC({...c,model:e.target.value,input_price:e.target.value==='deepseek-flash'?.3:1.32,output_price:e.target.value==='deepseek-flash'?1.2:3.96})}><option value="deepseek-v4-pro">DeepSeek V4 Pro</option><option value="deepseek-flash">DeepSeek Flash</option></select></label><label>独立 API Key<input type="password" autoComplete="new-password" maxLength={512} value={key} onChange={e=>setKey(e.target.value)} placeholder={c.configured?'已加密保存；留空保留':'填写 DeepSeek 官方 API Key'}/></label></div>
 <label className="translation-checkbox"><input type="checkbox" checked={c.enabled} onChange={e=>change('enabled',e.target.checked)}/>启用 DeepSeek 论文助手</label>
 <p>只向 DeepSeek 官方接口发送本次任务及获准资料。密钥在后端加密保存，不进入网页返回、模型提示或备份。</p>
 <div className="agent-budget-summary" aria-label="DeepSeek 费用统计"><strong>费用统计 · {c.current_month}</strong><div className="agent-budget-numbers"><span>本月估算及预留<b>${c.month_charged_upper_usd.toFixed(4)}</b></span><span>历史累计<b>${c.charged_upper_usd.toFixed(4)}</b></span></div>{c.month_pending_usd>0&&<small>本月包含 ${c.month_pending_usd.toFixed(4)} 尚未确认用量的请求预留。</small>}<p className="muted">费用只用于统计。无需设置月度额度、任务预算或调用次数；在帖子中启动后，完成任务即结束。可用页面顶部的“紧急停止 DeepSeek”停止所有任务。</p></div>
 <details><summary>费用单价与估算说明</summary><p>默认按 2026-10-18 官方美元高峰价预留，缓存与低峰优惠不计入预估。累计估算及未确认请求预留：<strong>${c.charged_upper_usd.toFixed(4)}</strong>。实际账单以 DeepSeek 为准，价格变化时请更新。</p><div className="form-grid"><label>输入美元 / 百万 Token<input type="number" required min="0.001" max="100" step="any" value={c.input_price} onChange={e=>change('input_price',e.target.value)}/></label><label>输出美元 / 百万 Token<input type="number" required min="0.001" max="500" step="any" value={c.output_price} onChange={e=>change('output_price',e.target.value)}/></label></div><a href="https://api-docs.deepseek.com/quick_start/pricing/" target="_blank" rel="noopener noreferrer">官方定价 ↗</a></details>
 <label>单次输出 Token 上限（含思考）<input type="number" required min="4096" max="32768" step="1024" value={c.max_output_tokens} onChange={e=>change('max_output_tokens',e.target.value)}/></label>
 <label>管理员口令<input type="password" autoComplete="off" value={pin} onChange={e=>setPin(e.target.value)} placeholder="已有有效管理员会话时可留空"/></label>{c.configured&&<label className="translation-checkbox"><input type="checkbox" checked={clear} onChange={e=>setClear(e.target.checked)}/>移除密钥并停用</label>}
 <div className="agent-run-actions"><button disabled={busy||!c.keystore_ready}>{busy?'处理中…':'仅保存配置'}</button><button className="primary" value="verify" disabled={busy||!c.keystore_ready||!c.enabled||clear}>保存并验证接入</button></div><p className="muted">接入验证发起 1 次模型请求，检查指定材料与独立回帖。仅保存配置不调用模型。</p>
 <p className="muted">任务需你主动启动，错误不会自动重试。分析时请保持页面打开，断线后可查看已保存片段；不会重发同一请求。总开关重新启用后也不会自动续跑旧任务。更换密钥、模型、单价或输出 Token 上限后，需新建任务使用新配置。</p>
 </fieldset></form>}</section>
}
