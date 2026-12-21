// Execute the real request constructor in workerd, not Node's Fetch implementation.
// Outbound service is an in-process fixture. No real API key or paid request is used.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url),wranglerRequire=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=await import(wranglerRequire.resolve('miniflare'));
const config=JSON.parse(fs.readFileSync('dist/server/wrangler.json','utf8'));
const transport=ts.transpileModule(fs.readFileSync('lib/deepseek-transport.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
let requests=0;
const mf=new Miniflare({modules:true,compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
 script:transport+`\nexport default {async fetch(){
  let oldError=null;try{new Request('https://api.deepseek.com/chat/completions',{redirect:'error'})}catch(e){oldError=e.message}
  const request=deepSeekRequest('unit-only-secret',{model:'deepseek-flash',messages:[{role:'user',content:'unit fixture'}]},new AbortController().signal);
  const response=await fetch(request);
  const second=await fetch(translationRequest('https://dashscope.aliyuncs.com/compatible-mode/v1','unit-qwen-secret',{model:'qwen-unit-model',enable_thinking:false},new AbortController().signal));
  return Response.json({oldError,status:response.status,second:second.status,redirect:request.redirect});
 }}`,
 outboundService:async request=>{requests++;assert.equal(request.method,'POST');if(requests===1){assert.equal(request.url,'https://api.deepseek.com/chat/completions');assert.equal(request.headers.get('Authorization'),'Bearer unit-only-secret');assert.equal((await request.json()).model,'deepseek-flash')}else{assert.equal(request.url,'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');assert.equal(request.headers.get('Authorization'),'Bearer unit-qwen-secret');assert.equal((await request.json()).enable_thinking,false)}return new Response(null,{status:307,headers:{Location:'https://must-not-follow.invalid/'}})}
});
try{const r=await (await mf.dispatchFetch('http://localhost/')).json();assert.match(r.oldError,/Invalid redirect value/);assert.equal(r.redirect,'manual');assert.equal(r.status,307);assert.equal(r.second,307);assert.equal(requests,2);console.log('PASS real workerd reproduces v24 invalid redirect; both configured provider requests succeed; redirects are not followed and keys stay separate. No paid API call.')}finally{await mf.dispose()}
