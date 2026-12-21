import {fail,ForumError} from './forum';
import {readAgentResponse} from './deepseek-agent-response';
export async function readAnalysisStream(res:Response,signal:AbortSignal,onProgress:(phase:string,text:string)=>Promise<void>){
 if(!res.headers.get('content-type')?.includes('text/event-stream')){
  const value=await readAgentResponse(res,signal),body=value?.choices?.[0]?.message?.content;
  if(typeof body==='string'&&body.length<=30000)await onProgress('正在校验分析结果',body);
  return value;
 }
 if(!res.body)fail(502,'AGENT_RESPONSE_EMPTY','DeepSeek 返回空响应，未自动重试');
 const reader=res.body.getReader(),decoder=new TextDecoder();let buffer='',event:string[]=[],answer='',finish:string|null=null,usage:any,bytes=0,last=0,done=false,hadTools=false,reasoning=false;
 const progress=async(force=false)=>{if(force||Date.now()-last>4000){last=Date.now();await onProgress(answer?'正在生成分析结果':reasoning?'正在思考（Max）':'等待 DeepSeek 响应',answer);}};
 const consume=async()=>{
  if(!event.length)return;const raw=event.join('\n');event=[];if(raw==='[DONE]'){done=true;return;}
  if(done)fail(502,'AGENT_STREAM_INVALID','结束标志后出现额外内容');
  let value:any;try{value=JSON.parse(raw)}catch{fail(502,'AGENT_RESPONSE_JSON','DeepSeek 流式响应格式不完整，未自动重试');}
  if(value.error)fail(502,'AGENT_PROVIDER_STREAM_ERROR','DeepSeek 在返回过程中报告错误，未自动重试');
  if(value.usage)usage=value.usage;
  if(!Array.isArray(value.choices)||value.choices.length>1)fail(502,'AGENT_RESPONSE_SCHEMA','DeepSeek 流式 choices 字段不兼容');
  const c=value.choices[0];if(!c)return;
  if(c.finish_reason!==null&&c.finish_reason!==undefined){if(typeof c.finish_reason!=='string')fail(502,'AGENT_RESPONSE_SCHEMA','DeepSeek 结束状态格式不兼容');finish=c.finish_reason;}
  const delta=c.delta||{};
  if(delta.tool_calls?.length)hadTools=true;
  if(delta.reasoning_content)reasoning=true; // Never store or expose private reasoning.
  if(delta.content!==null&&delta.content!==undefined){if(typeof delta.content!=='string')fail(502,'AGENT_RESPONSE_SCHEMA','DeepSeek 正文字段不兼容');answer+=delta.content;if(answer.length>30000)fail(502,'AGENT_FINAL_INVALID','回答超过长度，未发布不完整内容');}
  await progress();
 };
 try{
  for(;;){signal.throwIfAborted();let chunk:ReadableStreamReadResult<Uint8Array>;try{chunk=await reader.read()}catch{fail(502,'AGENT_RESPONSE_INTERRUPTED','读取 DeepSeek 响应时连接中断，已生成的片段保留，未自动重试');}
   bytes+=chunk.value?.byteLength||0;if(bytes>3000000)fail(502,'AGENT_RESPONSE_TOO_LARGE','DeepSeek 响应超过接收大小');
   buffer+=decoder.decode(chunk.value,{stream:!chunk.done});let index:number;
   while((index=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,index).replace(/\r$/,'');buffer=buffer.slice(index+1);if(!line)await consume();else if(line.startsWith('data:'))event.push(line.slice(5).trimStart());}
   if(chunk.done){if(buffer.trim().startsWith('data:'))event.push(buffer.trim().slice(5).trimStart());await consume();break;}
  }
  if(!finish)fail(502,'AGENT_STREAM_INCOMPLETE','DeepSeek 连接结束但未确认答案完成，片段已保留，未自动重试');
  return {choices:[{finish_reason:hadTools?'unexpected_tools':finish,message:{role:'assistant',content:answer}}],usage};
 }catch(error){if(error instanceof ForumError)throw error;fail(502,'AGENT_RESPONSE_INTERRUPTED','请求已停止或连接中断，未自动重试');}
 finally{await progress(true).catch(()=>{});await reader.cancel().catch(()=>{});}
}
