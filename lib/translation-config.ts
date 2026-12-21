import {translationBackups,MAX_TRANSLATION_ATTEMPTS} from './translation-recovery';
import {audit,fail,now,requireApprovalSession,type Actor,type Runtime} from './forum';
import {TRANSLATION_LIMITS,translationSchemas} from './translation-contracts';
import {PROVIDERS,providerDefaults,normalizeTranslationBase,type ProviderId} from './translation-providers';
const SETTING='deepseek_translation_v1',AAD=new TextEncoder().encode('owner:deepseek-translation:key:v1');
const enc=new TextEncoder();
const base64=(b:Uint8Array)=>btoa(String.fromCharCode(...b));
async function wrappingKey(e:Runtime){
 if(!e.FORUM_TRANSLATION_ENCRYPTION_KEY)fail(503,'TRANSLATION_KEYSTORE_UNAVAILABLE','站点尚未配置密钥加密服务，请联系维护者');
 try{const bytes=Uint8Array.from(atob(e.FORUM_TRANSLATION_ENCRYPTION_KEY),c=>c.charCodeAt(0));if(bytes.length!==32)throw Error();return await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])}catch{fail(503,'TRANSLATION_KEYSTORE_UNAVAILABLE','密钥加密服务配置无效')}
}
export async function translationSettings(e:Runtime){
 const row=await e.DB.prepare('SELECT value FROM settings WHERE key=?').bind(SETTING).first<{value:string}>(),raw=row?JSON.parse(row.value):{revision:0,enabled:false,encrypted_key:null,max_paper_usd:0,max_total_usd:0};
 const profiles=raw.providers||{deepseek:{...providerDefaults('deepseek'),encrypted_key:raw.encrypted_key||null}},provider:ProviderId=raw.active_provider||'deepseek',profile=profiles[provider]||providerDefaults(provider);
 return {...raw,...profile,provider,providers:profiles,enabled:raw.v26_enabled??raw.enabled};
}
export async function translationKey(e:Runtime,c:any){try{const key=await wrappingKey(e),iv=Uint8Array.from(atob(c.encrypted_key.iv),x=>x.charCodeAt(0)),data=Uint8Array.from(atob(c.encrypted_key.data),x=>x.charCodeAt(0));return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:AAD},key,data))}catch{fail(503,'TRANSLATION_KEY_UNAVAILABLE','无法读取已保存的翻译密钥，请在设置中重新配置')};}
export async function publicTranslationConfig(e:Runtime){const c=await translationSettings(e),total=(await e.DB.prepare('SELECT (SELECT COALESCE(SUM(charged_micro_usd),0) FROM paper_translation_jobs)+(SELECT COALESCE(SUM(charged_micro_usd),0) FROM reading_translations) AS n').first<any>()).n;return {resilience:{max_attempts:MAX_TRANSLATION_ATTEMPTS,backups:translationBackups(c).map(p=>({provider:p.provider,name:p.name,model:p.model}))},revision:c.revision,configured:!!c.encrypted_key,keystore_ready:!!e.FORUM_TRANSLATION_ENCRYPTION_KEY,enabled:false,legacy_enabled:!!c.enabled,active_paid_engine:'openai-v71',default_model:'gpt-6-luna',workbench:'/translation-workbench',legacy_paid_disabled:true,provider:c.provider,name:c.name,base_url:c.base_url,model:c.model,profiles:Object.entries(PROVIDERS).map(([id])=>{const p=c.providers[id]||providerDefaults(id as ProviderId),{encrypted_key,...safe}=p;return {id,...safe,configured:!!encrypted_key}}),max_paper_usd:c.max_paper_usd,max_total_usd:c.max_total_usd,charged_upper_usd:total/1000000,pricing:c.pricing,limits:TRANSLATION_LIMITS};}
export async function saveTranslationConfig(e:Runtime,a:Actor,input:unknown,req:Request){
 await requireApprovalSession(e,a,req);const p=translationSchemas.save_translation_config.parse(input),old=await translationSettings(e);
 if(old.revision!==p.expected_revision)fail(409,'REVISION_CONFLICT','翻译设置已修改，请刷新后重试');
 if(p.clear_key&&p.api_key)fail(400,'AMBIGUOUS_KEY','不能同时保存和移除密钥');
 const provider=p.provider||old.provider,previous=old.providers[provider]||providerDefaults(provider),model=p.model??previous.model;
 let base:string;try{base=normalizeTranslationBase(p.base_url??previous.base_url)}catch(e:any){fail(400,'INVALID_TRANSLATION_ENDPOINT',e.message)}
 if(!model)fail(400,'TRANSLATION_MODEL_REQUIRED','请填写该服务商控制台中的准确模型 ID');
 // A retained key can only be reused at its previously configured origin.
 if(previous.encrypted_key&&new URL(base).origin!==new URL(previous.base_url).origin&&!p.api_key&&!p.clear_key)fail(400,'NEW_ENDPOINT_KEY_REQUIRED','API 域名已改变，请填写该地址对应的密钥；不会把原密钥转发给新地址');
 let encrypted=previous.encrypted_key;
 if(p.api_key){const key=await wrappingKey(e),iv=crypto.getRandomValues(new Uint8Array(12));encrypted={iv:base64(iv),data:base64(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:AAD},key,enc.encode(p.api_key))))};}
 if(p.clear_key)encrypted=null;
 if(p.enabled&&!encrypted)fail(400,'TRANSLATION_KEY_REQUIRED','请先保存所选服务商的 API Key；每家只需配置一次');
 if(p.enabled)await wrappingKey(e);
 const pricing={input_per_million_usd:p.input_per_million_usd===undefined?(model===previous.model?previous.pricing.input_per_million_usd:null):p.input_per_million_usd,output_per_million_usd:p.output_per_million_usd===undefined?(model===previous.model?previous.pricing.output_per_million_usd:null):p.output_per_million_usd};
 if(p.enabled&&(p.max_paper_usd||p.max_total_usd)&&(pricing.input_per_million_usd===null||pricing.output_per_million_usd===null))fail(400,'PRICE_REQUIRED_FOR_BUDGET','启用美元额度前，请填写当前模型的输入和输出单价；不需要费用限制可把额度设为 0');
 const profile={...providerDefaults(provider),base_url:base,model,encrypted_key:encrypted,thinking_mode:p.thinking_mode??previous.thinking_mode,json_mode:p.json_mode??previous.json_mode,token_parameter:p.token_parameter??previous.token_parameter,pricing},profiles={...old.providers,[provider]:profile};
 // Old v25 code sees enabled=false, so a rollback cannot
 // silently start calls using another provider's key. The legacy DeepSeek key remains intact.
 const next={revision:old.revision+1,enabled:false,v26_enabled:p.enabled,encrypted_key:profiles.deepseek?.encrypted_key||null,providers:profiles,active_provider:provider,max_paper_usd:p.max_paper_usd,max_total_usd:p.max_total_usd,updated_at:now(),updated_by:a.id};
 const r=old.revision?await e.DB.prepare("UPDATE settings SET value=? WHERE key=? AND json_extract(value,'$.revision')=?").bind(JSON.stringify(next),SETTING,old.revision).run():await e.DB.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)').bind(SETTING,JSON.stringify(next)).run();
 if(!r.meta.changes)fail(409,'REVISION_CONFLICT','翻译设置已修改，请刷新');
 await audit(e.DB,a,'TRANSLATION_CONFIG_UPDATED',JSON.stringify({revision:next.revision,enabled:p.enabled,provider,base_url:base,model,key_changed:!!p.api_key||p.clear_key,max_paper_usd:p.max_paper_usd,max_total_usd:p.max_total_usd}));
 return {ok:true,config:await publicTranslationConfig(e)};
}
// Same site keystore; separate setting prevents reuse of another provider's credential.
export async function sealTranslationKey(e:Runtime,value:string){const key=await wrappingKey(e),iv=crypto.getRandomValues(new Uint8Array(12));return {iv:base64(iv),data:base64(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:AAD},key,enc.encode(value))))}}
