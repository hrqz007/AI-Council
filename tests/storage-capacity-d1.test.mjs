// Capacity metadata uses boundary fixtures; actual R2 uploads are only a few bytes.
// This exercises the production handlers with isolated real D1/R2, never the live site.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import ts from 'typescript';

const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=await import(wr.resolve('miniflare'));
fs.mkdirSync('.sites-runtime',{recursive:true});
const out=fs.mkdtempSync(path.resolve('.sites-runtime/storage-capacity-'));
for(const file of fs.readdirSync('lib').filter(name=>name.endsWith('.ts'))){
 const source=ts.transpileModule(fs.readFileSync('lib/'+file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from ['"](\.\/[^'"]+)['"]/g,"from '$1.mjs'");
 fs.writeFileSync(out+'/'+file.replace(/\.ts$/,'.mjs'),source);
}
const {authenticate,runTool,webAction}=await import(out+'/forum.mjs');
const {fileRoute,cleanupExpiredUploads}=await import(out+'/attachments.mjs');
const originalDigest=Object.getOwnPropertyDescriptor(crypto,'DigestStream');
class DigestStream extends WritableStream{
 constructor(){const state=createHash('sha256');let resolve,reject;const digest=new Promise((yes,no)=>{resolve=yes;reject=no});super({write(bytes){state.update(bytes)},close(){const bytes=state.digest();resolve(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))},abort(error){reject(error)}});this.digest=digest;}
}
Object.defineProperty(crypto,'DigestStream',{value:DigestStream,configurable:true});
const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("isolated capacity fixture")}}',compatibilityDate:'2026-05-22',d1Databases:['DB'],r2Buckets:['BUCKET'],outboundService:()=>{throw Error('Unexpected network in capacity tests')}});
const LIMIT=50_000_000_000,FILE_LIMIT=100_000_000,digest=bytes=>createHash('sha256').update(bytes).digest('hex');
let passed=0;
const test=async(name,fn)=>{await fn();passed++;console.log('PASS '+name)};
try{
 const db=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('BUCKET'),env={DB:db,BUCKET:bucket};
 for(const file of fs.readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())for(const statement of fs.readFileSync('drizzle/'+file,'utf8').replace(/^\s*--(?!>).*$/gm,'').split('--> statement-breakpoint').map(value=>value.trim()).filter(Boolean))await db.exec(statement.replace(/\n/g,' '));
 const headers={'oai-authenticated-user-id':'capacity-local-owner',origin:'https://forum.test','sec-fetch-site':'same-origin'};
 const req=(extra={})=>new Request('https://forum.test/api/forum',{method:'POST',headers:{...headers,...extra}});
 const owner=await authenticate(req(),env,'web'),shared=await authenticate(req(),env,'mcp');
 const pin='capacity-fixture-only-'+crypto.randomUUID();
 await webAction(env,owner,'setup_pin',{pin},req());
 const read=(actor=owner)=>runTool(env,actor,'get_storage_usage',{});
 await read();
 const topic='topic_capacity_fixture',reply='reply_capacity_fixture',time=new Date().toISOString();
 await db.prepare('INSERT INTO topics(id,title,category_id,author_id,attribution,body,is_test,created_at,updated_at,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(topic,'Isolated capacity fixture','research',owner.id,'test','No live data',1,time,time,'capacity-topic').run();
 await db.prepare('INSERT INTO tasks(topic_id,assignee,next_actor,updated_at) VALUES (?,?,?,?)').bind(topic,'AgentB','Owner',time).run();
 await db.prepare('INSERT INTO replies(id,topic_id,author_id,attribution,body,created_at,request_hash) VALUES (?,?,?,?,?,?,?)').bind(reply,topic,owner.id,'test','Preserve relationship',time,'capacity-reply').run();
 let sequence=0,browser;
 const next=()=> 'storage-boundary-'+(++sequence);
 const textUpload=text=>runTool(env,owner,'upload_attachment',{topic_id:topic,reply_id:reply,filename:'small-capacity-fixture.txt',text_content:text,request_id:next()});
 const start=(size,sha=digest('x'))=>runTool(env,owner,'upload_attachment',{topic_id:topic,reply_id:reply,filename:'small-multipart-fixture.txt',size_bytes:size,sha256:sha,request_id:next()});
 const put=(id,bytes,extra={})=>fileRoute(new Request('https://forum.test/api/files/'+id+'?part=1',{method:'PUT',headers:{...headers,...extra},body:bytes}),env,id);
 const clearRate=()=>db.prepare("DELETE FROM auth_attempts WHERE id LIKE 'write-rate:%'").run();
 const expirePending=async()=>{await db.prepare("UPDATE attachments SET expires_at='2000-01-01T00:00:00Z' WHERE state='PENDING'").run();await cleanupExpiredUploads(env)};
 const policy=()=>db.prepare("SELECT * FROM storage_policy WHERE id='forum'").first();

 await test('anonymous, shared/agent identity, locked session, wrong PIN and cross-origin cannot alter quota',async()=>{
  const before=await policy(),input={max_bytes:LIMIT,max_file_bytes:FILE_LIMIT};
  await assert.rejects(()=>authenticate(new Request('https://forum.test/mcp'),env,'mcp'),error=>error.status===401);
  for(const actor of [shared,{...shared,id:'agent:AgentB',role:'AGENT'}])await assert.rejects(()=>webAction(env,actor,'set_storage_limit',input,req()),error=>error.code==='PI_REQUIRED');
  await assert.rejects(()=>webAction(env,owner,'set_storage_limit',input,req()),error=>error.code==='APPROVAL_SESSION_REQUIRED');
  await assert.rejects(()=>webAction(env,owner,'unlock_approval',{pin:'invalid-fixture-pin'},req()));
  const unlocked=await webAction(env,owner,'unlock_approval',{pin},req()),cookie=unlocked.headers.get('set-cookie').split(';')[0];browser=req({cookie});
  await assert.rejects(()=>webAction(env,owner,'set_storage_limit',input,req({cookie,origin:'https://not-forum.test'})),error=>error.code==='ORIGIN_REJECTED');
  assert.deepEqual(await policy(),before);
 });

 await test('50 GB is accepted; max+1, fractional capacity and 100 MB+1 per-file settings reject atomically',async()=>{
  const input={max_bytes:LIMIT,max_file_bytes:FILE_LIMIT};
  const before=await policy();
  for(const bad of [{...input,max_bytes:LIMIT+1},{...input,max_bytes:LIMIT-.5},{...input,max_file_bytes:FILE_LIMIT+1}])await assert.rejects(()=>webAction(env,owner,'set_storage_limit',bad,browser));
  assert.deepEqual(await policy(),before);
  await webAction(env,owner,'set_storage_limit',input,browser);
  const usage=await read();assert.equal(usage.max_bytes,LIMIT);assert.equal(usage.application_max_bytes,LIMIT);assert.equal(usage.max_file_bytes,FILE_LIMIT);
  for(const channel of ['web_upload','https_multipart_upload'])assert.equal(usage.transfer_capabilities[channel].max_file_bytes,FILE_LIMIT);
  const audit=await db.prepare("SELECT detail FROM audit_logs WHERE event='STORAGE_LIMIT_UPDATED' ORDER BY created_at DESC LIMIT 1").first();assert.deepEqual(JSON.parse(audit.detail),input);
 });

 let original;
 await test('real small multipart bytes preserve reply ownership, SHA256, idempotency and download bytes',async()=>{
  const bytes=new TextEncoder().encode('50 GB quota: real small file\n'),started=await start(bytes.length,digest(bytes));
  await assert.rejects(()=>put(started.attachment_id,bytes,{'x-chunk-sha256':'0'.repeat(64)}),error=>error.code==='CHECKSUM_MISMATCH');
  assert.equal((await (await put(started.attachment_id,bytes,{'x-chunk-sha256':digest(bytes)})).json()).ok,true);
  const complete=await runTool(env,owner,'complete_upload',{attachment_id:started.attachment_id});
  assert.equal(complete.attachment.state,'READY');assert.equal(complete.attachment.sha256,digest(bytes));assert.equal(complete.attachment.reply_id,reply);
  assert.equal((await runTool(env,owner,'complete_upload',{attachment_id:started.attachment_id})).idempotent,true);
  const row=await db.prepare('SELECT * FROM attachments WHERE id=?').bind(started.attachment_id).first();
  assert.deepEqual(Buffer.from(await (await bucket.get(row.object_key)).arrayBuffer()),Buffer.from(bytes));
  const response=await fileRoute(new Request('https://forum.test/api/files/'+started.attachment_id,{headers}),env,started.attachment_id);
  assert.equal(response.headers.get('x-content-sha256'),digest(bytes));assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from(bytes));
  original={row,bytes};
 });

 await test('100 MB reservation succeeds without uploading 100 MB; max+1 fails without reservation',async()=>{
  const before=await read(),large=await start(FILE_LIMIT);assert.equal(large.file_committed,false);
  assert.equal((await read()).reserved_bytes,before.reserved_bytes+FILE_LIMIT);
  await assert.rejects(()=>start(FILE_LIMIT+1));
  assert.equal((await read()).reserved_bytes,before.reserved_bytes+FILE_LIMIT);
  await expirePending();assert.equal((await read()).reserved_bytes,before.reserved_bytes);
 });

 await test('four concurrent reservations keep only three identity slots and report capacity separately',async()=>{
  await clearRate();const before=await read();
  const results=await Promise.allSettled(Array.from({length:4},()=>start(1)));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,3);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'UPLOAD_SLOTS_FULL');
  const after=await read();assert.equal(after.current_identity_uploads.limit,3);assert.equal(after.current_identity_uploads.in_use,3);assert.equal(after.reserved_bytes,before.reserved_bytes+3);
  await expirePending();assert.equal((await read()).current_identity_uploads.in_use,0);
 });

 // Synthetic database metadata tests arithmetic at 50 GB; no synthetic R2 blobs.
 const clearSynthetic=()=>db.prepare("DELETE FROM attachments WHERE id LIKE 'file_capacity_synthetic_%'").run();
 const fillTo=async(total)=>{
  await clearSynthetic();const usage=await read();let remaining=total-usage.used_bytes-usage.reserved_bytes,n=0;
  const rows=[];
  while(remaining>0){const size=Math.min(remaining,FILE_LIMIT),id='file_capacity_synthetic_'+(++n);rows.push(db.prepare("INSERT INTO attachments(id,topic_id,uploader_id,filename,mime_type,size_bytes,sha256,object_key,state,request_hash,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,'READY',?,?,?)").bind(id,topic,owner.id,'boundary-metadata.txt','text/plain',size,'0'.repeat(64),id,id,time,'2099-01-01T00:00:00Z'));remaining-=size;}
  for(let i=0;i<rows.length;i+=80)await db.batch(rows.slice(i,i+80));
 };

 await test('uploads cross the old 10 GB boundary and include both used and reserved bytes at exactly 50 GB',async()=>{
  await clearRate();await fillTo(10_100_000_000);assert.equal((await textUpload('x')).attachment.state,'READY');
  await fillTo(LIMIT-5);const pending=await start(4,digest('data'));
  const before=await read();assert.equal(before.used_bytes+before.reserved_bytes,LIMIT-1);
  await assert.rejects(()=>textUpload('xx'),error=>error.code==='STORAGE_QUOTA');
  assert.equal((await textUpload('x')).attachment.state,'READY');
  const full=await read();assert.equal(full.used_bytes+full.reserved_bytes,LIMIT);assert.equal(full.reserved_bytes,4);
  await assert.rejects(()=>start(1),error=>error.code==='STORAGE_QUOTA');
  await put(pending.attachment_id,new TextEncoder().encode('data'));
  assert.equal((await runTool(env,owner,'complete_upload',{attachment_id:pending.attachment_id})).attachment.state,'READY');
  const completed=await read();assert.equal(completed.used_bytes,LIMIT);assert.equal(completed.reserved_bytes,0);
 });

 await test('parallel final-byte uploads cannot overbook the 50 GB quota',async()=>{
  await clearRate();await fillTo(LIMIT-1);
  const results=await Promise.allSettled([textUpload('a'),textUpload('b')]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.code,'STORAGE_QUOTA');
  const usage=await read();assert.equal(usage.used_bytes+usage.reserved_bytes,LIMIT);
 });

 await test('later administrator downsize persists without deleting files, content or attachment relationships',async()=>{
  const before=await read(),rowBefore=await db.prepare('SELECT * FROM attachments WHERE id=?').bind(original.row.id).first();
  const topicBefore=await db.prepare('SELECT * FROM topics WHERE id=?').bind(topic).first();
  await webAction(env,owner,'set_storage_limit',{max_bytes:10_000_000_000,max_file_bytes:FILE_LIMIT},browser);
  const after=await read();assert.equal(after.max_bytes,10_000_000_000);assert.equal(after.used_bytes,before.used_bytes);assert.equal(after.file_count,before.file_count);
  await assert.rejects(()=>textUpload('x'),error=>error.code==='STORAGE_QUOTA');
  assert.equal((await read()).max_bytes,10_000_000_000,'read does not reset an administrator choice');
  assert.deepEqual(await db.prepare('SELECT * FROM attachments WHERE id=?').bind(original.row.id).first(),rowBefore);
  assert.deepEqual(await db.prepare('SELECT * FROM topics WHERE id=?').bind(topic).first(),topicBefore);
  assert.deepEqual(Buffer.from(await (await bucket.get(original.row.object_key)).arrayBuffer()),Buffer.from(original.bytes));
  await clearSynthetic();await webAction(env,owner,'set_storage_limit',{max_bytes:LIMIT,max_file_bytes:FILE_LIMIT},browser);
  assert.equal((await read()).max_bytes,LIMIT);
  await webAction(env,owner,'lock_approval',{},browser);
  await assert.rejects(()=>webAction(env,owner,'set_storage_limit',{max_bytes:LIMIT,max_file_bytes:FILE_LIMIT},browser),error=>error.code==='APPROVAL_SESSION_REQUIRED');
 });
 console.log('TOTAL '+passed+' CAPACITY GROUPS PASSED (isolated real D1/R2; tiny real files; metadata-only GB boundaries)');
}finally{await mf.dispose();if(originalDigest)Object.defineProperty(crypto,'DigestStream',originalDigest);else delete crypto.DigestStream;}
