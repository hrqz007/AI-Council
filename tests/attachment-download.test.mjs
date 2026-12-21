import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import ts from 'typescript';
fs.mkdirSync('.sites-runtime',{recursive:true});const out=fs.mkdtempSync(path.resolve('.sites-runtime/download-test-'));
for(const file of fs.readdirSync('lib').filter(n=>n.endsWith('.ts'))){let s=ts.transpileModule(fs.readFileSync('lib/'+file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'");fs.writeFileSync(out+'/'+file.replace(/\.ts$/,'.mjs'),s)}
const {authenticate,runTool,hash}=await import(out+'/forum.mjs'),{handleMcp}=await import(out+'/mcp.mjs'),{fileRoute}=await import(out+'/attachments.mjs');
const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');for(const f of fs.readdirSync('drizzle').filter(n=>n.endsWith('.sql')).sort())sql.exec(fs.readFileSync('drizzle/'+f,'utf8'));
class Stmt{constructor(q){this.q=q;this.args=[]}bind(...a){this.args=a;return this}async first(){return sql.prepare(this.q).get(...this.args)||null}async all(){return {results:sql.prepare(this.q).all(...this.args)}}async run(){return {meta:{changes:Number(sql.prepare(this.q).run(...this.args).changes)}}}}
const db={prepare:q=>new Stmt(q),async batch(s){return Promise.all(s.map(x=>x.run()))}};
const objects=new Map();let objectVersion='1',shortRead=false,changeDuringGet=false;
const digest=b=>createHash('sha256').update(b).digest('hex');
const meta=b=>({size:b.length,version:objectVersion,etag:digest(b)});
const env={DB:db,BUCKET:{async head(k){return objects.has(k)?meta(objects.get(k)):null},async get(k,options){const b=objects.get(k);if(!b)return null;const m=meta(b);if(options?.onlyIf?.etagMatches!==undefined&&options.onlyIf.etagMatches!==m.etag)return m;const range=options?.range;let part=range?b.subarray(range.offset,range.offset+range.length):b;if(shortRead)part=part.subarray(0,part.length-1);return {...m,version:changeDuringGet?'changed':m.version,range,body:new Response(part).body,text:async()=>new TextDecoder().decode(part)}}}};
const request=(headers={})=>new Request('https://forum.test/mcp',{headers});
const human=await authenticate(request({'oai-authenticated-user-id':'owner'}),env,'web'),agent=await authenticate(request({'oai-authenticated-user-id':'owner'}),env,'mcp');
const topic='topic_download_unit';
sql.prepare('INSERT INTO topics(id,title,category_id,author_id,attribution,body,created_at,updated_at,request_hash) VALUES (?,?,?,?,?,?,?,?,?)').run(topic,'download unit','research',human.id,'Owner','No experiment','2026-10-20','2026-10-20','unit');
sql.prepare("INSERT INTO tasks(topic_id,status,assignee,next_actor,updated_at) VALUES (?,'PROPOSED','AgentB','','2026-10-20')").run(topic);
const small=Buffer.from('small exact UTF-8 内容\n'),large=Buffer.alloc(20*1024*1024);for(let i=0;i<large.length;i++)large[i]=(i*31+7)%256;
function add(suffix,bytes,mime,name){const id='file_'+suffix.repeat(28);objects.set(id,bytes);sql.prepare("INSERT INTO attachments(id,topic_id,uploader_id,filename,mime_type,size_bytes,sha256,object_key,request_hash,state,created_at,expires_at,ready_at) VALUES (?,?,?,?,?,?,?,?,?,'READY',?,?,?)").run(id,topic,agent.id,name,mime,bytes.length,digest(bytes),id,'unit-'+suffix,'2026-10-20','2026-10-20','2026-10-20');return id}
const smallId=add('a',small,'text/plain','small.txt'),largeId=add('b',large,'application/zip','large.zip');
const call=(name,p,a=agent)=>runTool(env,a,name,p),manifest=id=>call('get_attachment_download',{attachment_id:id});
const mcp=async(name,p,headers={'oai-authenticated-user-id':'owner'})=>handleMcp(new Request('https://forum.test/mcp',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:p}})}),env);
let passed=0;async function test(name,fn){sql.prepare("DELETE FROM auth_attempts WHERE id LIKE 'download-chunk:%'").run();await fn();console.log('PASS '+name);passed++}
await test('small file exact bytes, hash, terminal and zero-length EOF',async()=>{const m=await manifest(smallId);const c=await call('read_attachment_chunk',{attachment_id:smallId,file_version:m.file_version,offset:0});assert.equal(c.eof,true);assert.equal(c.next_offset,small.length);assert.deepEqual(Buffer.from(c.data_base64,'base64'),small);assert.equal(c.chunk_sha256,digest(small));const eof=await call('read_attachment_chunk',{attachment_id:smallId,file_version:m.file_version,offset:small.length});assert.equal(eof.length,0);assert.equal(eof.eof,true)});
await test('exact 20 MiB full stream with interruption/resume and independent full SHA256',async()=>{const m=await manifest(largeId);let offset=0;const received=[];while(offset<m.total_bytes){if(offset===1048576){const renewed=await manifest(largeId);assert.equal(renewed.file_version,m.file_version)}const c=await call('read_attachment_chunk',{attachment_id:largeId,file_version:m.file_version,offset,length:262144});assert.equal(c.offset,offset);const b=Buffer.from(c.data_base64,'base64');assert.equal(digest(b),c.chunk_sha256);assert.equal(b.length,c.length);received.push(b);offset=c.next_offset;assert.equal(c.eof,offset===large.length)}assert.equal(offset,20971520);assert.equal(digest(Buffer.concat(received)),digest(large))});
await test('MCP has one bounded binary field and summary contains no copy',async()=>{const m=await manifest(largeId);const r=await(await mcp('read_attachment_chunk',{attachment_id:largeId,file_version:m.file_version,offset:0,length:1024})).json();assert.equal(r.result.isError,false);assert.equal(Buffer.from(r.result.structuredContent.data_base64,'base64').length,1024);assert.equal(JSON.parse(r.result.content[0].text).data_base64,undefined)});
await test('unauthenticated, no-read, test-only, wrong-ID rejected before storage',async()=>{assert.equal((await mcp('get_attachment_download',{attachment_id:smallId},{})).status,401);await assert.rejects(()=>call('get_attachment_download',{attachment_id:smallId},{...agent,permissions:[]}),e=>e.code==='SCOPE_DENIED');await assert.rejects(()=>call('get_attachment_download',{attachment_id:smallId},{...agent,testOnly:true}),e=>e.code==='NOT_FOUND');await assert.rejects(()=>manifest('file_'+'c'.repeat(28)),e=>e.code==='ATTACHMENT_NOT_FOUND')});
await test('disabled topic and over-limit cannot use chunks to bypass original policy',async()=>{sql.prepare('INSERT INTO topic_file_policies(topic_id,enabled,revision,updated_by,updated_at,last_event_id) VALUES (?,0,1,?,?,?)').run(topic,human.id,'2026-10-20','unit');await assert.rejects(()=>manifest(largeId),e=>e.code==='DOWNLOAD_POLICY_LIMIT');sql.prepare('DELETE FROM topic_file_policies').run();sql.prepare('UPDATE attachments SET size_bytes=? WHERE id=?').run(100000001,largeId);await assert.rejects(()=>manifest(largeId),e=>e.code==='DOWNLOAD_POLICY_LIMIT');sql.prepare('UPDATE attachments SET size_bytes=? WHERE id=?').run(large.length,largeId)});
await test('pinned version rejects replacement, changed R2 version, and range races',async()=>{const m=await manifest(smallId);objectVersion='2';await assert.rejects(()=>call('read_attachment_chunk',{attachment_id:smallId,file_version:m.file_version,offset:0}),e=>e.code==='DOWNLOAD_VERSION_CHANGED');objectVersion='1';changeDuringGet=true;await assert.rejects(()=>call('read_attachment_chunk',{attachment_id:smallId,file_version:m.file_version,offset:0}),e=>e.code==='DOWNLOAD_VERSION_CHANGED');changeDuringGet=false});
await test('invalid ranges and truncated storage rejected',async()=>{const m=await manifest(smallId);await assert.rejects(()=>call('read_attachment_chunk',{attachment_id:smallId,file_version:m.file_version,offset:small.length+1}),e=>e.code==='DOWNLOAD_OFFSET_INVALID');await assert.rejects(()=>call('read_attachment_chunk',{attachment_id:smallId,file_version:m.file_version,offset:0,length:262145}));shortRead=true;await assert.rejects(()=>call('read_attachment_chunk',{attachment_id:smallId,file_version:m.file_version,offset:0}),e=>e.code==='DOWNLOAD_LENGTH_MISMATCH');shortRead=false});
await test('new HTTPS tickets bind version and preserve exact original binary',async()=>{const grant=await call('download_attachment',{attachment_id:smallId,format:'https'});const request=()=>new Request('https://forum.test/api/files/'+smallId,{headers:{Authorization:'Bearer '+grant.transfer_token}});assert.deepEqual(Buffer.from(await(await fileRoute(request(),env,smallId)).arrayBuffer()),small);sql.prepare('UPDATE attachments SET sha256=? WHERE id=?').run('f'.repeat(64),smallId);await assert.rejects(()=>fileRoute(request(),env,smallId),e=>e.code==='DOWNLOAD_VERSION_CHANGED');sql.prepare('UPDATE attachments SET sha256=? WHERE id=?').run(digest(small),smallId)});
await test('expired HTTPS grant distinct from tampered/wrong-file, renewed grant works',async()=>{const g=await call('download_attachment',{attachment_id:smallId});const req=(id,t)=>new Request('https://forum.test/api/files/'+id,{headers:{Authorization:'Bearer '+t}});sql.prepare('UPDATE transfer_tickets SET expires_at=? WHERE token_hash=?').run('2000-01-01',await hash(g.transfer_token));await assert.rejects(()=>fileRoute(req(smallId,g.transfer_token),env,smallId),e=>e.code==='TRANSFER_EXPIRED');await assert.rejects(()=>fileRoute(req(largeId,g.transfer_token),env,largeId),e=>e.code==='TRANSFER_DENIED');await assert.rejects(()=>fileRoute(req(smallId,'ht_'+'0'.repeat(64)),env,smallId),e=>e.code==='TRANSFER_DENIED');const fresh=await call('download_attachment',{attachment_id:smallId});assert.equal((await fileRoute(req(smallId,fresh.transfer_token),env,smallId)).status,200);assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM audit_logs').all()).includes(fresh.transfer_token))});
await test('deletion immediately stops later blocks and rate limit is finite',async()=>{const m=await manifest(smallId);sql.prepare('UPDATE attachments SET deleted_at=? WHERE id=?').run('2026-10-20',smallId);await assert.rejects(()=>call('read_attachment_chunk',{attachment_id:smallId,file_version:m.file_version,offset:0}),e=>e.code==='ATTACHMENT_NOT_FOUND');sql.prepare('UPDATE attachments SET deleted_at=NULL WHERE id=?').run(smallId);sql.prepare("UPDATE auth_attempts SET attempts=180 WHERE id=?").run('download-chunk:'+agent.id);await assert.rejects(()=>manifest(smallId),e=>e.code==='DOWNLOAD_RATE_LIMIT'&&e.details.retry_after_seconds<=60)});
await test('selected ZIP mode reads bounded source without inflating large neighbours',async()=>{
 const {makeZip}=await import(out+'/zip.mjs');
 const bytes=makeZip([{name:'large.bin',bytes:new Uint8Array(600000)},...Array.from({length:130},(_,i)=>({name:'src/'+i+'.py',bytes:new TextEncoder().encode('print("material only")\n')}))]);
 const id=add('d',bytes,'application/zip','selected.zip');
 await assert.rejects(()=>call('list_zip_members',{attachment_id:id}),e=>e.code==='ZIP_LIMIT');
 const m=await call('list_zip_members',{attachment_id:id,mode:'selected_members',limit:2});assert.equal(m.total_members,131);assert.equal(m.members[0].small_member_readable,false);
 const r=await call('read_zip_text_member',{attachment_id:id,mode:'selected_members',member_index:1});assert.equal(r.text,'print("material only")\n');assert.equal(r.member.crc_verified,true);
 await assert.rejects(()=>call('read_zip_text_member',{attachment_id:id,mode:'selected_members',member_index:0}),e=>e.code==='ZIP_TEXT_MEMBER_REQUIRED');
 const {zipMembers}=await import(out+'/zip-review.mjs');
 const unsafe=makeZip([{name:'abc/unsafe.txt',bytes:new Uint8Array([1])}]);const text=Buffer.from(unsafe);for(let p=text.indexOf('abc/');p>=0;p=text.indexOf('abc/',p+4))text.write('../x',p);assert.throws(()=>zipMembers(text,Date.now()+10000,true),e=>e.code==='ZIP_UNSUPPORTED_OR_INVALID');
});
if(process.env.REAL_DOWNLOAD_ZIP)await test('read-only real supplied archive source member after hash verification',async()=>{
 sql.prepare("DELETE FROM auth_attempts WHERE id LIKE 'file-read-rate:%'").run();
 const bytes=fs.readFileSync(process.env.REAL_DOWNLOAD_ZIP);assert.equal(bytes.length,17505536);assert.equal(digest(bytes),'90bbac561aa6337bac9a7d51866fb0ebb44e46335bc326059df7fb582984ef63');
 const id=add('e',bytes,'application/zip','original.zip'),m=await call('list_zip_members',{attachment_id:id,mode:'selected_members',offset:0,limit:50});assert.equal(m.total_members,1872);
 const member=m.members.find(x=>x.name==='hiddenbench_g0/analyze.py');assert.ok(member);
 const r=await call('read_zip_text_member',{attachment_id:id,mode:'selected_members',member_index:member.index});assert.equal(r.member.size_bytes,12902);assert.equal(r.member.crc_verified,true);assert.equal(r.archive_sha256_verified,true);
});
await test('cached existing tool name can obtain manifest and chunks with identical checks',async()=>{const m=await(await mcp('download_attachment',{attachment_id:smallId,format:'manifest'})).json();assert.equal(m.result.isError,false);const v=m.result.structuredContent.file_version;const c=await(await mcp('download_attachment',{attachment_id:smallId,format:'chunk',file_version:v,offset:0})).json();assert.deepEqual(Buffer.from(c.result.structuredContent.data_base64,'base64'),small);assert.equal(JSON.parse(c.result.content[0].text).data_base64,undefined);const bad=await(await mcp('download_attachment',{attachment_id:smallId,format:'chunk',offset:0})).json();assert.equal(bad.result.structuredContent.error.code,'INVALID_INPUT');assert.equal((await mcp('download_attachment',{attachment_id:smallId,format:'manifest'},{})).status,401)});

await test('100 MB range transfer streams every byte, resumes across 20 MiB, and keeps legacy response bounded',async()=>{
 const total=100000000,block=Buffer.from(Array.from({length:65536},(_,i)=>i%256));
 const expected=createHash('sha256');for(let pos=0;pos<total;pos+=block.length)expected.update(block.subarray(0,Math.min(block.length,total-pos)));const sha=expected.digest('hex');
 const id=add('9',small,'application/zip','hundred-mb.zip');sql.prepare('UPDATE attachments SET size_bytes=?,sha256=? WHERE id=?').run(total,sha,id);
 const oldBucket=env.BUCKET,m={size:total,version:'100mb',etag:sha};let largestRange=0;
 env.BUCKET={...oldBucket,async head(k){return k===id?m:oldBucket.head(k)},async get(k,options){if(k!==id)return oldBucket.get(k,options);assert.ok(options?.range,'100 MB must not be read whole');const {offset,length}=options.range;largestRange=Math.max(largestRange,length);const b=Buffer.alloc(length);for(let i=0;i<length;i++)b[i]=(offset+i)%256;return {...m,range:options.range,body:new Response(b).body}}};
 try{
  const manifest100=await manifest(id);assert.equal(manifest100.policy_limit_bytes,total);assert.equal(manifest100.total_bytes,total);
  const actual=createHash('sha256');let offset=0,count=0;
  while(offset<total){
   // Emulate passage to another request-rate window; production limits are unchanged.
   if(count&&count%120===0)sql.prepare("DELETE FROM auth_attempts WHERE id LIKE 'download-chunk:%'").run();
   if(offset===20*1024*1024)assert.equal((await manifest(id)).file_version,manifest100.file_version);
   const c=await call('download_attachment',{attachment_id:id,format:'chunk',file_version:manifest100.file_version,offset,length:262144});
   const bytes=Buffer.from(c.data_base64,'base64');assert.equal(c.offset,offset);assert.equal(bytes.length,c.length);assert.equal(c.chunk_sha256,digest(bytes));assert.equal(c.next_offset,offset+bytes.length);assert.equal(c.eof,c.next_offset===total);actual.update(bytes);offset=c.next_offset;count++;
  }
  assert.equal(actual.digest('hex'),sha);assert.equal(offset,total);assert.equal(count,382);assert.equal(largestRange,262144);
  const {attachmentResource}=await import(out+'/file-resources.mjs');await assert.rejects(()=>attachmentResource(env,agent,id),e=>e.code==='FILE_READ_LIMIT'&&e.details.limit_bytes===20971520);
  sql.prepare("UPDATE attachments SET mime_type='text/csv' WHERE id=?").run(id);assert.equal((await manifest(id)).policy_limit_bytes,total);
  sql.prepare('UPDATE attachments SET size_bytes=? WHERE id=?').run(total+1,id);await assert.rejects(()=>manifest(id),e=>e.code==='DOWNLOAD_POLICY_LIMIT'&&e.details.limit_bytes===total);
  sql.prepare('UPDATE attachments SET size_bytes=? WHERE id=?').run(total,id);sql.prepare('INSERT INTO topic_file_policies(topic_id,enabled,revision,updated_by,updated_at,last_event_id) VALUES (?,0,1,?,?,?)').run(topic,human.id,'2026-10-21','100mb');await assert.rejects(()=>manifest(id),e=>e.code==='DOWNLOAD_POLICY_LIMIT');sql.prepare('DELETE FROM topic_file_policies').run();
 }finally{env.BUCKET=oldBucket}
});
await test('100 MB native PDF/ZIP shared streaming pipeline holds only one upload part and rejects over-limit before fetch',async()=>{
 const {importNativeParts}=await import(out+'/native-file.mjs');const total=100000000,partSize=5*1024*1024,oldFetch=globalThis.fetch;let fetched=0,saved=0,maxPart=0,count=0;
 const expected=createHash('sha256'),received=createHash('sha256');
 try{
  globalThis.fetch=async()=>{fetched++;let position=0;return new Response(new ReadableStream({pull(controller){if(position===total){controller.close();return}const bytes=Buffer.alloc(Math.min(65536,total-position));for(let i=0;i<bytes.length;i++)bytes[i]=(position+i)%256;expected.update(bytes);position+=bytes.length;controller.enqueue(bytes)}}),{headers:{'content-length':String(total)}})};
  await assert.rejects(()=>importNativeParts('https://files.oaiusercontent.com/test',total+1,partSize,async()=>{},true),e=>e.code==='NATIVE_IMPORT_LIMIT');assert.equal(fetched,0);
  await importNativeParts('https://files.oaiusercontent.com/test',total,partSize,async(part,bytes)=>{assert.equal(part,++count);maxPart=Math.max(maxPart,bytes.length);saved+=bytes.length;received.update(bytes)},true);
  assert.equal(fetched,1);assert.equal(saved,total);assert.equal(count,20);assert.equal(maxPart,partSize);assert.equal(received.digest('hex'),expected.digest('hex'));
 }finally{globalThis.fetch=oldFetch}
});
await test('100 MB automatic PDF digest is streaming, checks signature split across chunks and rejects overflow',async()=>{
 class DigestStream extends WritableStream{constructor(){const h=createHash('sha256');let resolve,reject;const digest=new Promise((r,j)=>{resolve=r;reject=j});super({write(b){h.update(b)},close(){resolve(h.digest().buffer)},abort(){reject(Error('aborted'))}});this.digest=digest}}
 Object.defineProperty(crypto,'DigestStream',{value:DigestStream,configurable:true});const {measurePdf}=await import(out+'/paper-fetch.mjs');
 const header=Buffer.from('%PDF-1.7\n'),trailer=Buffer.from('\nstartxref\n9\n%%EOF\n');
 const make=total=>{
  let pos=0;
  const hash=createHash('sha256');
  return {hash,body:new ReadableStream({pull(c){
   if(pos===total){c.close();return}
   const n=pos<header.length?1:Math.min(65536,total-pos),b=Buffer.alloc(n,65);
   if(pos<header.length)b[0]=header[pos];
   const end=total-trailer.length;
   if(pos+n>end)trailer.copy(b,Math.max(0,end-pos),Math.max(0,pos-end));
   pos+=n;hash.update(b);c.enqueue(b);
  }})};
 };
 const full=make(100000000),m=await measurePdf(full.body,100000000,null);assert.equal(m.size_bytes,100000000);assert.equal(m.sha256,full.hash.digest('hex'));
 const over=make(100000001);await assert.rejects(()=>measurePdf(over.body,100000000,null),e=>e.code==='PDF_FETCH_LIMIT'&&e.details.actual_size_bytes===100000001&&e.details.limit_bytes===100000000);
});
console.log('TOTAL '+passed+' DOWNLOAD GROUPS PASSED');
