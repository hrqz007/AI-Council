import {autoTranslationPolicy} from './auto-translation-policy';
import {audit,fail,now,requireApprovalSession,type Runtime,type Actor} from './forum';
import {sealTranslationKey} from './translation-config';
import {OA_PRICES,OA_LIMITS,OA_NOTICE,oaSchemas} from './openai-translation-contracts';
const SETTING='openai_translation_v71';
export async function openaiConfig(e:Runtime){const r=await e.DB.prepare('SELECT value FROM settings WHERE key=?').bind(SETTING).first<any>();return r?JSON.parse(r.value):{revision:0,enabled:false,max_active_batches:2,encrypted_key:null}}
export async function safeOpenaiConfig(e:Runtime){const c=await openaiConfig(e),ledger=await e.DB.prepare('SELECT COALESCE(SUM(encumbered_micro),0) AS n FROM openai_translation_runs').first<any>();return {revision:c.revision,enabled:!!c.enabled,configured:!!c.encrypted_key,keystore_ready:!!e.FORUM_TRANSLATION_ENCRYPTION_KEY,global_budget_usd:null,global_budget_enforced:false,budget_policy:'PER_TASK_ONLY',max_active_batches:c.max_active_batches,committed_and_reserved_usd:ledger.n/1e6,automatic:await autoTranslationPolicy(e),default_model:'gpt-6-luna',endpoint:'https://api.openai.com/v1',pricing:OA_PRICES,limits:OA_LIMITS,notice:OA_NOTICE,automatic_fallback:false}}
export async function saveOpenaiConfig(e:Runtime,a:Actor,input:any,req:Request){
 await requireApprovalSession(e,a,req);const p=oaSchemas.save_openai_translation_config.parse(input),c=await openaiConfig(e);
 if(c.revision!==p.expected_revision)fail(409,'REVISION_CONFLICT','设置已改变，请重新读取');
 if(p.api_key&&p.clear_key)fail(400,'AMBIGUOUS_KEY','不能同时删除与设置密钥');
 const encrypted=p.api_key?await sealTranslationKey(e,p.api_key):p.clear_key?null:c.encrypted_key;
 if(p.enabled&&(!encrypted||!e.FORUM_TRANSLATION_ENCRYPTION_KEY))fail(409,'OPENAI_CONFIG_REQUIRED','启用前请保存 OpenAI API Key 并配置密钥加密服务');
 // Legacy global_budget_usd is accepted but ignored. Preserve any stored value as history only.
 const d={...c,revision:c.revision+1,enabled:p.enabled,encrypted_key:encrypted,max_active_batches:p.max_active_batches,updated_at:now()};
 const r=c.revision?await e.DB.prepare("UPDATE settings SET value=? WHERE key=? AND json_extract(value,'$.revision')=?").bind(JSON.stringify(d),SETTING,c.revision).run():await e.DB.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)').bind(SETTING,JSON.stringify(d)).run();
 if(!r.meta.changes)fail(409,'REVISION_CONFLICT','设置已改变');
 await audit(e.DB,a,'OPENAI_TRANSLATION_CONFIG_UPDATED',JSON.stringify({revision:d.revision,enabled:d.enabled,budget_policy:'PER_TASK_ONLY',key_changed:!!p.api_key||p.clear_key}));return {ok:true,config:await safeOpenaiConfig(e)}
}
