import {z} from 'zod';
import {fail} from './forum';
// Accept provider-compatible nullable fields. The focused workflow rejects all
// tool calls after settling valid usage; no model-directed tools are executed.
export const responseUsage=z.object({prompt_tokens:z.number().int().nonnegative(),completion_tokens:z.number().int().nonnegative()});
const output=z.object({choices:z.array(z.object({finish_reason:z.string(),message:z.object({role:z.literal('assistant'),content:z.string().nullish(),reasoning_content:z.string().nullish(),tool_calls:z.array(z.object({id:z.string().min(1).max(200),type:z.literal('function'),function:z.object({name:z.string().min(1).max(128),arguments:z.string().max(12000)})})).nullish()})})).length(1)});
export function parseAgentResponse(value:unknown){
 const result=output.safeParse(value);
 if(!result.success){
  // Only schema paths/codes: never persist model content, reasoning or credentials.
  const details=result.error.issues.slice(0,3).map(i=>i.path.map(p=>typeof p==='number'?String(p):String(p).replace(/[^a-zA-Z_]/g,'')).join('.')+':'+i.code).join(', ');
  fail(502,'AGENT_RESPONSE_SCHEMA','DeepSeek 返回字段格式不兼容（'+details+'）；进度已保存，未自动重试。');
 }
 return result.data;
}
export async function readAgentResponse(res:Response,signal:AbortSignal){
 if(!res.body)fail(502,'AGENT_RESPONSE_EMPTY','DeepSeek 返回空响应；费用预留保留，未自动重试。');
 const reader=res.body.getReader(),parts:Uint8Array[]=[];let n=0;
 try{
  for(;;){signal.throwIfAborted();let chunk:ReadableStreamReadResult<Uint8Array>;
   try{chunk=await reader.read()}catch{fail(502,'AGENT_RESPONSE_INTERRUPTED','读取 DeepSeek 响应时连接中断；费用预留保留，未自动重试。');}
   if(chunk.done)break;n+=chunk.value.length;
   if(n>3000000)fail(502,'AGENT_RESPONSE_TOO_LARGE','DeepSeek 响应超过接收大小；费用预留保留，未自动重试。');
   parts.push(chunk.value);
  }
  const bytes=new Uint8Array(n);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  const text=new TextDecoder().decode(bytes).trim();
  if(!text)fail(502,'AGENT_RESPONSE_EMPTY','DeepSeek 连接结束但未返回内容；费用预留保留，未自动重试。');
  try{return JSON.parse(text)}catch{fail(502,'AGENT_RESPONSE_JSON','DeepSeek 响应不是完整 JSON；费用预留保留，未自动重试。');}
 }finally{await reader.cancel().catch(()=>{});}
}
