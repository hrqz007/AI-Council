import {z} from 'zod';
import {audit,fail,now,requireApprovalSession,type Actor,type Runtime} from './forum';
import {agentUsage} from './deepseek-agent-budget';
const SETTING='deepseek_agent_v1';
const aad=new TextEncoder().encode('forum:deepseek-agent:v1');
const b64=(b:Uint8Array)=>btoa(String.fromCharCode(...b));
export const agentConfigSchema=z.object({expected_revision:z.number().int().min(0),enabled:z.boolean(),api_key:z.string().trim().min(8).max(512).optional(),clear_key:z.boolean().default(false),model:z.enum(['deepseek-v4-pro','deepseek-flash']),input_price:z.number().positive().max(100),output_price:z.number().positive().max(500),max_output_tokens:z.number().int().min(4096).max(32768)}).strict();
async function wrappingKey(e:Runtime){try{const bytes=Uint8Array.from(atob(e.FORUM_TRANSLATION_ENCRYPTION_KEY||''),c=>c.charCodeAt(0));if(bytes.length!==32)throw Error();return await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])}catch{fail(503,'KEYSTORE_UNAVAILABLE','站点密钥加密服务未就绪')}}
export async function agentConfig(e:Runtime){const r=await e.DB.prepare('SELECT value FROM settings WHERE key=?').bind(SETTING).first<any>();const c=r?JSON.parse(r.value):{revision:0,enabled:false,encrypted_key:null,model:'deepseek-v4-pro',input_price:1.32,output_price:3.96,max_output_tokens:32768};const {max_total_usd,max_run_usd,max_month_usd,budget_month,renew_monthly,max_calls,...rest}=c;return {...rest,execution_revision:c.execution_revision??c.revision};}
export async function agentKey(e:Runtime,c:any){try{const key=await wrappingKey(e),iv=Uint8Array.from(atob(c.encrypted_key.iv),v=>v.charCodeAt(0)),data=Uint8Array.from(atob(c.encrypted_key.data),v=>v.charCodeAt(0));return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad},key,data))}catch{fail(503,'AGENT_KEY_UNAVAILABLE','请重新保存 DeepSeek 智能体密钥')}}
export async function publicAgentConfig(e:Runtime){const {encrypted_key,...c}=await agentConfig(e),usage=await agentUsage(e);return {...c,configured:!!encrypted_key,keystore_ready:!!e.FORUM_TRANSLATION_ENCRYPTION_KEY,thinking:'enabled',reasoning_effort:'max',current_month:usage.month,budget_timezone:'UTC+08:00',month_charged_upper_usd:usage.monthly/1e6,month_pending_usd:usage.pending/1e6,charged_upper_usd:usage.lifetime/1e6,pricing_date:'2026-10-18',pricing_url:'https://api-docs.deepseek.com/quick_start/pricing/'};}
export async function saveAgentConfig(e:Runtime,a:Actor,input:unknown,req:Request){
 await requireApprovalSession(e,a,req);const p=agentConfigSchema.parse(input),old=await agentConfig(e);
 if(old.revision!==p.expected_revision)fail(409,'REVISION_CONFLICT','设置已更新，请刷新');
 if(p.api_key&&p.clear_key)fail(400,'AMBIGUOUS_KEY','不能同时保存和移除密钥');
 let encrypted=old.encrypted_key;
 if(p.api_key){const key=await wrappingKey(e),iv=crypto.getRandomValues(new Uint8Array(12));encrypted={iv:b64(iv),data:b64(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,new TextEncoder().encode(p.api_key))))};}
 if(p.clear_key)encrypted=null;
 if(p.enabled&&!encrypted)fail(400,'AGENT_KEY_REQUIRED','请先填写 DeepSeek API Key');
 const {api_key,clear_key,expected_revision,...settings}=p;
 const executionChanged=!!api_key||clear_key||['enabled','model','input_price','output_price','max_output_tokens'].some(k=>(settings as any)[k]!==old[k]);
 const next={...settings,encrypted_key:encrypted,revision:old.revision+1,execution_revision:old.execution_revision+(executionChanged?1:0)};
 const r=old.revision?await e.DB.prepare("UPDATE settings SET value=? WHERE key=? AND json_extract(value,'$.revision')=?").bind(JSON.stringify(next),SETTING,old.revision).run():await e.DB.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)').bind(SETTING,JSON.stringify(next)).run();
 if(!r.meta.changes)fail(409,'REVISION_CONFLICT','设置已被另一会话更新');
 await e.DB.prepare("INSERT OR IGNORE INTO users(id,name,role,created_at) VALUES ('agent:DeepSeek','DeepSeek','AGENT',?)").bind(now()).run();
 await audit(e.DB,a,'DEEPSEEK_AGENT_CONFIG_UPDATED',JSON.stringify({...settings,revision:next.revision,key_changed:!!api_key||clear_key}));
 return {ok:true,config:await publicAgentConfig(e)};
}
