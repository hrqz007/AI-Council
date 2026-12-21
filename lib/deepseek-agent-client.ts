export async function agentStep(runId:string,signal:AbortSignal){
 const response=await fetch('/api/forum',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'agent_step',input:{run_id:runId}}),signal});
 if(!response.ok){const b:any=await response.json();throw Error(b.error?.message||'无法执行任务')}
 if(!response.body)throw Error('未收到任务状态，请刷新');
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',result:any;
 for(;;){const r=await reader.read();buffer+=decoder.decode(r.value,{stream:!r.done});const lines=buffer.split('\n');buffer=lines.pop()||'';for(const line of lines){if(!line.trim())continue;const event=JSON.parse(line);if(event.type==='result')result=event;}if(r.done)break;}
 if(!result)throw Error('连接已中断，请重新读取任务状态；不会自动重试');if(!result.ok)throw Error(result.error?.message||'任务未完成');return result.run;
}
