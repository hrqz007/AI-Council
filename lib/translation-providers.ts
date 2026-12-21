import {TRANSLATION_MODEL,TRANSLATION_PRICING} from './translation-contracts';
export const PROVIDERS={
 deepseek:{name:'DeepSeek',base_url:'https://api.deepseek.com',model:TRANSLATION_MODEL,thinking_mode:'deepseek',docs:'https://api-docs.deepseek.com/'},
 qwen:{name:'阿里云百炼 / Qwen',base_url:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'',thinking_mode:'enable_thinking',docs:'https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope'},
 siliconflow:{name:'硅基流动 / SiliconFlow',base_url:'https://api.siliconflow.cn/v1',model:'',thinking_mode:'enable_thinking',docs:'https://docs.siliconflow.cn/docs/api/chat-completions-post'},
 custom:{name:'其他 OpenAI 兼容服务',base_url:'',model:'',thinking_mode:'none',docs:''}
} as const;
export type ProviderId=keyof typeof PROVIDERS;
// Only independently verified Owner may set this URL. No per-request URL or header overrides.
export function normalizeTranslationBase(value:string):string{
 let u:URL;try{u=new URL(value)}catch{throw Error('请填写服务商提供的 HTTPS Base URL')}
 const h=u.hostname.toLowerCase();
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.port&&u.port!=='443'||!h.includes('.')||!/[a-z]/i.test(h)||!h.split('.').every(p=>/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(p))||/\.(?:localhost|local|internal|lan|home|test|invalid)$/.test(h)||/^(?:localhost|metadata\.)/.test(h))throw Error('API 地址须为公开 HTTPS 域名，不含密钥、查询参数、内网地址或自定义端口');
 u.pathname=u.pathname.replace(/\/+$/,'').replace(/\/chat\/completions$/,'');
 return u.toString().replace(/\/$/,'');
}
export function providerDefaults(provider:ProviderId){return {...PROVIDERS[provider],json_mode:true,token_parameter:'max_tokens',encrypted_key:null,pricing:provider==='deepseek'?{...TRANSLATION_PRICING}:{input_per_million_usd:null,output_per_million_usd:null}}}
// Qwen-MT is a dedicated translator, not a chat/instruction model. Model selection
// determines the wire protocol even for an already-saved profile or a compatible proxy.
export function isQwenMtModel(model:unknown):boolean{return typeof model==='string'&&/^qwen-mt-(?:plus|flash|lite|turbo)(?:-\d{4}-\d{2}-\d{2})?$/.test(model.trim())}
export function providerSnapshot(c:any){const mt=isQwenMtModel(c.model);return {provider:c.provider,name:c.name,base_url:c.base_url,model:c.model,protocol:mt?'qwen-mt-en-zh-1':'chat-json-en-zh-1',thinking_mode:mt?'none':c.thinking_mode,json_mode:mt?false:c.json_mode,token_parameter:mt?'max_tokens':c.token_parameter,pricing:c.pricing}}
export function qwenMtPayload(c:any,source:string,maxTokens:number){
 return {model:c.model,messages:[{role:'user',content:source}],stream:false,max_tokens:maxTokens,translation_options:{source_lang:'English',target_lang:'Chinese',domains:'This text is from a computer-science research paper. Use standard academic terminology and Simplified Chinese. Preserve formulas, code, citations, numerical results and uncertainty. Translate the supplied source faithfully without summarizing or adding claims.'}};
}
export function compatiblePayload(c:any,messages:any[],maxTokens:number){
 return {model:c.model,messages,stream:false,[c.token_parameter||'max_tokens']:maxTokens,...(c.json_mode?{response_format:{type:'json_object'}}:{}),...(c.thinking_mode==='deepseek'?{thinking:{type:'disabled'}}:c.thinking_mode==='enable_thinking'?{enable_thinking:false}:{})};
}
