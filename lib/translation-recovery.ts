import {PROVIDERS,normalizeTranslationBase,type ProviderId} from './translation-providers';

export const MAX_TRANSLATION_ATTEMPTS=3;
export const MAX_TRANSLATION_ISSUES=3;
export const isTranslationQualityFailure=(code:string)=>/^(?:TRANSLATION_PROVIDER|DEEPSEEK)_(?:NO_CHINESE|INVALID_TRANSLATION|INCOMPLETE)$/.test(code||'');
const transient=(code:string)=>/^(?:TRANSLATION_PROVIDER|DEEPSEEK)_HTTP_(?:429|500|502|503|504)$/.test(code||'');

// Only use independently saved profiles, with each profile's own origin/key and
// protocol. No arbitrary model names, URLs, credentials or PDF instructions.
export function translationBackups(config:any){
 if(!config.enabled)return [];
 return (Object.keys(PROVIDERS) as ProviderId[]).filter(id=>id!==config.provider).flatMap(provider=>{
  const p=config.providers?.[provider];if(!p?.encrypted_key||!p.model||!p.base_url)return [];
  if((config.max_paper_usd||config.max_total_usd)&&(p.pricing?.input_per_million_usd==null||p.pricing?.output_per_million_usd==null))return [];
  try{if(normalizeTranslationBase(p.base_url)!==p.base_url)return []}catch{return []}
  return [{...config,...p,provider}];
 });
}
export function translationRecovery(chunk:any,config:any,lastProvider?:string,retryAfterMs=0){
 if(chunk.state!=='FAILED'||!config.enabled||chunk.attempts>=MAX_TRANSLATION_ATTEMPTS)return null;
 const quality=isTranslationQualityFailure(chunk.error_code),temporary=transient(chunk.error_code);
 if(!quality&&!temporary)return null; // Unknown outcomes, credentials, billing and storage need explicit attention.
 const previous=lastProvider||config.provider,backup=translationBackups(config)[0];
 // One alternate profile only. Repeating invalid output on the same model is not
 // useful redundancy; an alternate also remains subject to the shared budget.
 const chosen=quality?(previous===config.provider?backup:null):chunk.attempts===1?config:previous===config.provider?(backup||config):null;
 if(!chosen)return null;
 const delay=Math.max(chunk.attempts===1?2000:8000,retryAfterMs);
 const updated=Date.parse(chunk.updated_at),wait=Math.max(0,(Number.isFinite(updated)?updated:Date.now())+delay-Date.now());
 return {config:chosen,public:{provider:chosen.provider,name:chosen.name,model:chosen.model,attempt:chunk.attempts+1,wait_ms:wait,switched:chosen.provider!==previous}};
}
