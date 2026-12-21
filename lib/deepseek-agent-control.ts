import {audit,fail,now,type Actor,type Runtime} from './forum';
import {agentConfig} from './deepseek-agent-config';

export async function agentControl(e:Runtime){return await e.DB.prepare("SELECT * FROM agent_control WHERE id='deepseek'").first<any>();}
export async function activeAgentControl(e:Runtime){const control=await agentControl(e);if(!control||control.stopped)fail(409,'AGENT_EMERGENCY_STOPPED','DeepSeek 已被紧急停止，请先在顶部重新启用。旧任务不会自动继续。');return control;}
export async function publicAgentControl(e:Runtime){const c=await agentConfig(e),control=await agentControl(e),counts=await e.DB.prepare("SELECT SUM(CASE WHEN state='RUNNING' THEN 1 ELSE 0 END) AS running,SUM(CASE WHEN state='READY' THEN 1 ELSE 0 END) AS ready,SUM(CASE WHEN lock_token IS NOT NULL AND lock_until>? THEN 1 ELSE 0 END) AS in_flight FROM agent_runs").bind(Date.now()).first<any>();return {...control,stopped:!!control?.stopped,configured:!!c.encrypted_key,enabled:c.enabled,running:counts.running||0,ready:counts.ready||0,in_flight:counts.in_flight||0};}
export async function stopAllAgents(e:Runtime,a:Actor){
 await e.DB.batch([
  e.DB.prepare("UPDATE agent_control SET stopped=1,epoch=epoch+1,updated_at=? WHERE id='deepseek'").bind(now()),
  e.DB.prepare("UPDATE agent_runs SET state='STOPPED',phase='已由总开关停止',error='已保存内容。已调用过模型的分析不会重新收费续跑。',updated_at=? WHERE state IN ('READY','RUNNING','PAUSED','FAILED','BUDGET_PAUSED','LIMIT_REACHED')").bind(now())
 ]);
 await audit(e.DB,a,'DEEPSEEK_EMERGENCY_STOPPED','全站停止；禁止新调用和旧请求发布，保留费用与进度');
 return {ok:true,control:await publicAgentControl(e)};
}
export async function enableAgents(e:Runtime,a:Actor){
 await e.DB.prepare("UPDATE agent_control SET stopped=0,updated_at=? WHERE id='deepseek'").bind(now()).run();
 await audit(e.DB,a,'DEEPSEEK_REENABLED','允许手动启动或继续；没有自动续跑旧任务');
 return {ok:true,control:await publicAgentControl(e)};
}

// Durable stop state is shared across Worker instances and browser tabs.
// The epoch also invalidates an old request if stop and enable happen between polls.
export async function withAgentStopSignal<T>(e:Runtime,run:any,parent:AbortSignal,work:(signal:AbortSignal)=>Promise<T>){
 const controller=new AbortController(),abort=()=>controller.abort();let checking=false;
 parent.addEventListener('abort',abort,{once:true});if(parent.aborted)abort();
 const check=async()=>{if(checking)return;checking=true;try{
  const control=await agentControl(e),current=await e.DB.prepare('SELECT state,lock_token FROM agent_runs WHERE id=?').bind(run.id).first<any>();
  if(!control||control.stopped||control.epoch!==run.control_epoch||current?.state!=='RUNNING'||current?.lock_token!==run.lock_token)abort();
 }catch{abort()}finally{checking=false}};
 const timer=setInterval(check,1000);
 try{await check();controller.signal.throwIfAborted();return await work(controller.signal)}finally{clearInterval(timer);parent.removeEventListener('abort',abort);}
}
