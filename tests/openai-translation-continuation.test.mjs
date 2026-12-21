import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';
const source=ts.transpileModule(fs.readFileSync('lib/openai-translation-continuation.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const {continueTranslation,canDriveTranslation}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
let passed=0;
const snapshot=(extra={})=>({run:{id:'same-confirmed-run',state:'RUNNING',error_code:null,execution:{auto_continue:true,manually_paused:false},...extra},counts:{completed:1,pending:1,failed:1}});
async function test(name,fn){await fn();passed++;console.log('PASS '+name)}
await test('lost HTTP response recovers by read before advancing, waits for lock, never creates/retries a task',async()=>{
 const actions=[],waits=[];let reads=0,sends=0;
 await continueTranslation('same-confirmed-run',{call:async(action)=>{actions.push(action);if(action.endsWith('_read'))return snapshot({busy:++reads===2});sends++;if(sends===1)throw Error('lost reply');return snapshot({state:'PARTIAL'})},update:()=>{},notice:()=>{},wait:async ms=>{waits.push(ms)}},new AbortController().signal);
 assert.deepEqual(actions,['openai_translation_read','openai_translation_advance','openai_translation_read','openai_translation_read','openai_translation_advance']);assert.equal(sends,2);assert.ok(waits.includes(2000));
});
await test('ordinary failed segments continue automatically to end and terminal read never calls model',async()=>{
 let sends=0,read=0;const actions=[];
 await continueTranslation('same-confirmed-run',{call:async a=>{actions.push(a);if(a.endsWith('_read')){read++;return snapshot()}return snapshot({state:++sends===3?'PARTIAL':'RUNNING'})},update:()=>{},notice:()=>{},wait:async()=>{}},new AbortController().signal);
 assert.equal(sends,3);assert.equal(read,1,'a successful advancement already returns the latest state');
 await continueTranslation('same-confirmed-run',{call:async a=>{assert.equal(a,'openai_translation_read');return snapshot({state:'PARTIAL'})},update:()=>{},notice:()=>{}},new AbortController().signal);
});
await test('refresh uses persisted consent and same run; manually paused and unconfirmed tasks stay stopped',async()=>{
 for(const run of [{execution:{auto_continue:true,manually_paused:true}},{execution:{auto_continue:false}},{state:'QUOTED'}]){let calls=0;await continueTranslation('same-confirmed-run',{call:async a=>{calls++;assert.equal(a,'openai_translation_read');return snapshot(run)},update:()=>{},notice:()=>{}},new AbortController().signal);assert.equal(calls,1)}
 let sends=0;await continueTranslation('same-confirmed-run',{call:async(a,p)=>{assert.equal(p.run_id,'same-confirmed-run');if(a.endsWith('_read'))return snapshot();sends++;return snapshot({state:'COMPLETED'})},update:()=>{},notice:()=>{}},new AbortController().signal);assert.equal(sends,1);
});
await test('durable rate cooldown waits; permission/authentication failure cannot become blind retries',async()=>{
 let now=100,sent=0;const waits=[];await continueTranslation('same-confirmed-run',{call:async a=>{if(a.endsWith('_read'))return snapshot({execution:{auto_continue:true,next_attempt_at:30100}});sent++;return snapshot({state:'COMPLETED'})},update:()=>{},notice:()=>{},now:()=>now,wait:async ms=>{waits.push(ms);now+=ms}},new AbortController().signal);assert.equal(sent,1);assert.equal(waits.reduce((a,b)=>a+b,0),30000);
 let count=0;await assert.rejects(()=>continueTranslation('same-confirmed-run',{call:async()=>{count++;throw Object.assign(Error('login'),{status:401})},update:()=>{},notice:()=>{}},new AbortController().signal));assert.equal(count,1);
});
await test('temporary read failures back off and recover, while manual abort stops the next action',async()=>{
 let reads=0,sends=0;const waits=[];await continueTranslation('same-confirmed-run',{call:async a=>{if(a.endsWith('_read')){if(++reads<4)throw Error('offline');return snapshot()}sends++;return snapshot({state:'COMPLETED'})},update:()=>{},notice:()=>{},wait:async ms=>{waits.push(ms)}},new AbortController().signal);assert.equal(sends,1);assert.deepEqual(waits,[2000,4000,8000]);
 const c=new AbortController();let calls=0;await continueTranslation('same-confirmed-run',{call:async()=>{calls++;return snapshot()},update:()=>c.abort(),notice:()=>{},wait:async()=>{}},c.signal);assert.equal(calls,1);
});
await test('free preparation resumes persisted pages after a lost response and stops at the fee quote',async()=>{
 for(const mode of ['IMMEDIATE','BATCH']){
  const actions=[],seen=[];let cursor=39,lost=false;
  const current=()=>snapshot({mode,state:cursor===42?'QUOTED':'PREPARING',execution:{auto_continue:false},preparation:{processed_pages:cursor,total_pages:42,skipped_pages:cursor>40?1:0}});
  await continueTranslation('same-confirmed-run',{call:async(a,p)=>{assert.equal(p.run_id,'same-confirmed-run');actions.push(a);if(a.endsWith('_read'))return current();assert.equal(a,'openai_translation_prepare');cursor++;if(!lost){lost=true;throw Error('response lost after page persisted')}return current()},update:v=>seen.push(v.run.preparation.processed_pages),notice:()=>{},wait:async()=>{}},new AbortController().signal);
  assert.equal(cursor,42);assert.equal(actions.filter(a=>a.endsWith('_prepare')).length,3);assert.ok(seen.includes(40));assert.ok(seen.includes(42));assert.ok(actions.every(a=>a.endsWith('_read')||a.endsWith('_prepare')));
 }
});
await test('deterministic preparation failure terminates; a stored failed run cannot loop',async()=>{
 let calls=0;
 await assert.rejects(()=>continueTranslation('same-confirmed-run',{call:async a=>{calls++;if(a.endsWith('_read'))return snapshot({state:'PREPARING',execution:{auto_continue:false}});throw Object.assign(Error('capacity'),{code:'TRANSLATION_SEGMENT_LIMIT',status:413})},update:()=>{},notice:()=>{},wait:async()=>{}},new AbortController().signal),e=>e.code==='TRANSLATION_SEGMENT_LIMIT');
 assert.equal(calls,2);
 await continueTranslation('same-confirmed-run',{call:async a=>{assert.equal(a,'openai_translation_read');return snapshot({state:'FAILED',error_code:'SOURCE_EMPTY'})},update:()=>{},notice:()=>{},wait:async()=>{}},new AbortController().signal);
});
await test('recoverable server interruption continues the existing confirmed run without retrying failed units',async()=>{
 for(const error_code of ['OPENAI_OPERATION_UNCONFIRMED','SOURCE_UNRESOLVED','OUTPUT_INVALID_TRANSLATION']){
 const actions=[];await continueTranslation('same-confirmed-run',{call:async a=>{actions.push(a);return snapshot(a.endsWith('_read')?{state:'PAUSED',error_code}:{state:'PARTIAL'})},update:()=>{},notice:()=>{},wait:async()=>{}},new AbortController().signal);
 assert.deepEqual(actions,['openai_translation_read','openai_translation_advance']);
 }
});
await test('successful steps reuse authoritative responses, with no per-paragraph read round trips',async()=>{
 const actions=[];let done=0;
 await continueTranslation('same-confirmed-run',{call:async a=>{actions.push(a);if(a.endsWith('_read'))return snapshot();return snapshot({state:++done===4?'COMPLETED':'RUNNING'})},update:()=>{},notice:()=>{},wait:async()=>{}},new AbortController().signal);
 assert.deepEqual(actions,['openai_translation_read',...Array(4).fill('openai_translation_advance')]);
});
await test('a pause returned by the server stops immediately even when response reuse is enabled',async()=>{
 let advances=0;await continueTranslation('same-confirmed-run',{call:async a=>a.endsWith('_read')?snapshot():(advances++,snapshot({execution:{auto_continue:false,manually_paused:true}})),update:()=>{},notice:()=>{},wait:async()=>{}},new AbortController().signal);assert.equal(advances,1);
});
await test('wake eligibility cannot override manual pauses, failed service authorization, or an unconfirmed budget',async()=>{
 assert.equal(canDriveTranslation(snapshot().run),true);
 assert.equal(canDriveTranslation(snapshot({state:'PREPARING',execution:{auto_continue:false}}).run),true);
 for(const extra of [{state:'QUOTED'},{state:'PARTIAL'},{state:'CANCELLED'},{execution:{auto_continue:true,manually_paused:true}},{error_code:'OPENAI_HTTP_401'},{execution:{auto_continue:false}},{config:{automatic_job_id:'site-owned'}}])assert.equal(canDriveTranslation(snapshot(extra).run),false);
 assert.equal(canDriveTranslation(snapshot({state:'PAUSED',error_code:'SOURCE_UNRESOLVED'}).run),true);
});
await test('unmount abort releases a waiting driver without applying a later stale response',async()=>{
 const c=new AbortController();let finish,updates=0,entered;
 const started=new Promise(resolve=>entered=resolve);
 const running=continueTranslation('same-confirmed-run',{call:async a=>{if(a.endsWith('_read'))return snapshot();entered();return new Promise(resolve=>finish=resolve)},update:()=>updates++,notice:()=>{},wait:async()=>{}},c.signal);
 await started;c.abort();await running;assert.equal(updates,1);finish(snapshot({state:'COMPLETED'}));await Promise.resolve();assert.equal(updates,1);
});
await test('a mismatched response never replaces the visible current task',async()=>{
 let updates=0;
 await assert.rejects(()=>continueTranslation('same-confirmed-run',{call:async()=>snapshot({id:'other-task'}),update:()=>updates++,notice:()=>{},wait:async()=>{}},new AbortController().signal),e=>e.code==='TRANSLATION_NOT_FOUND');assert.equal(updates,0);
});
await test('a timed-out paid response is reconciled by reading the committed result, never resent',async()=>{
 const actions=[];let committed=false;
 await continueTranslation('same-confirmed-run',{call:async action=>{actions.push(action);if(action.endsWith('_read'))return snapshot({state:committed?'PARTIAL':'RUNNING'});return new Promise(resolve=>setTimeout(()=>{committed=true;resolve(snapshot({state:'PARTIAL'}))},15))},timeoutMs:5,update:()=>{},notice:()=>{},wait:async()=>new Promise(resolve=>setTimeout(resolve,25))},new AbortController().signal);
 assert.deepEqual(actions,['openai_translation_read','openai_translation_advance','openai_translation_read']);
});
console.log('TOTAL '+passed+' driver tests passed; paid API calls=0.');
