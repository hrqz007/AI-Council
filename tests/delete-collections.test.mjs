// Isolated real-handler integration tests. No production writes, network or paid API calls.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import ts from 'typescript';
fs.mkdirSync('.sites-runtime',{recursive:true});
const out=fs.mkdtempSync(path.resolve('.sites-runtime/delete-collections-'));
for(const name of fs.readdirSync('lib').filter(n=>n.endsWith('.ts'))){
 const compiled=ts.transpileModule(fs.readFileSync('lib/'+name,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'");
 fs.writeFileSync(out+'/'+name.replace(/\.ts$/,'.mjs'),compiled);
}
const {authenticate,runTool,webAction}=await import(out+'/forum.mjs');
const {CATEGORIES}=await import(out+'/contracts.mjs');
const {topicExport,researchBackup}=await import(out+'/exports.mjs');
const sql=new DatabaseSync(out+'/isolated.sqlite');sql.exec('PRAGMA foreign_keys=ON');
for(const f of fs.readdirSync('drizzle').filter(n=>n.endsWith('.sql')).sort())sql.exec(fs.readFileSync('drizzle/'+f,'utf8'));
class Statement{
 constructor(q){this.q=q;this.args=[]}bind(...args){this.args=args;return this}
 async first(){return sql.prepare(this.q).get(...this.args)||null}
 async all(){return {results:sql.prepare(this.q).all(...this.args)}}
 async run(){const r=sql.prepare(this.q).run(...this.args);return {success:true,meta:{changes:Number(r.changes)}}}
}
const env={DB:{prepare:q=>new Statement(q),async batch(statements){sql.exec('BEGIN');try{const r=[];for(const s of statements)r.push(/^SELECT/i.test(s.q)?await s.all():await s.run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}}};
const objects=new Map();env.BUCKET={async put(key,value){const bytes=new Uint8Array(await new Response(value).arrayBuffer());objects.set(key,bytes);return {size:bytes.length}},async get(key){const bytes=objects.get(key);return bytes?{size:bytes.length,body:new Response(bytes).body,text:async()=>new TextDecoder().decode(bytes)}:null},async head(key){const bytes=objects.get(key);return bytes?{size:bytes.length}:null}};
const req=(headers={})=>new Request('https://forum.test/api/forum',{method:'POST',headers:{origin:'https://forum.test',...headers}});
const human=await authenticate(req({'oai-authenticated-user-id':'isolated-delete-owner'}),env,'web');
const shared=await authenticate(req({'oai-authenticated-user-id':'isolated-delete-owner'}),env,'mcp');
const pin='isolated-'+crypto.randomUUID();await webAction(env,human,'setup_pin',{pin},req());
const unlocked=await webAction(env,human,'unlock_approval',{pin},req());
const browser=req({cookie:unlocked.headers.get('set-cookie').split(';')[0]});
const call=(name,input)=>runTool(env,human,name,input);
const remove=(kind,id)=>webAction(env,human,'soft_delete',{object_type:kind,object_id:id,confirmation:'移入回收站'},browser);
const restore=item=>webAction(env,human,'restore_trash',{recycle_id:item.recycle_id},browser);
let passed=0;async function test(name,fn){sql.prepare("DELETE FROM auth_attempts WHERE id LIKE 'write-rate:%'").run();await fn();console.log('PASS '+name);passed++}
let paper,reading,synthesis,reply,file,otherTopic,experience;
await test('every discussion category supports delete, list hiding, and restoration',async()=>{
 for(const c of CATEGORIES){
  const t=await call('create_topic',{title:'Delete coverage '+c.id,body:'Keep original content',category_id:c.id,is_test:true,request_id:'delete-category-'+c.id});
  const removed=await remove('topic',t.topic_id);
  assert.equal((await call('list_topics',{category_id:c.id,collection:'all'})).topics.some(x=>x.id===t.topic_id),false);
  await assert.rejects(()=>call('read_topic',{topic_id:t.topic_id}),e=>e.code==='NOT_FOUND');
  await restore(removed);assert.equal((await call('read_topic',{topic_id:t.topic_id})).topic.body,'Keep original content');otherTopic=t.topic_id;
 }
});
await test('paper deletion hides its reading, discussion, search and files; restores original bytes',async()=>{
 const created=await call('create_paper',{metadata:{title:'Paper deletion fixture'},is_test:true,request_id:'delete-paper-fixture'});paper=created.paper;
 reading=await call('save_paper_document',{paper_id:paper.id,kind:'READING',source_pdf_id:null,title:'Independent fixture',data:{sections:{overview:'UniqueNeedle729 original opinion'},brief:{},evidence:[]},expected_revision:0,request_id:'delete-reading-fixture',reason:'isolated test'});
 synthesis=await call('save_paper_document',{paper_id:paper.id,kind:'SYNTHESIS',source_pdf_id:null,title:'Synthesis fixture',data:{summary:'Original synthesis',agreements:'',disagreements:'',open_questions:'',reading_ids:[reading.document_id]},expected_revision:0,request_id:'delete-synthesis-fixture',reason:'isolated test'});
 reply=await call('post_paper_reply',{paper_id:paper.id,body:'Original paper discussion',request_id:'delete-paper-reply'});
 file=await call('upload_attachment',{topic_id:paper.thread_id,reply_id:reply.reply_id,filename:'original.txt',text_content:'Preserve attached evidence',request_id:'delete-paper-file'});
 const bytes=JSON.stringify([...objects]);
 const removed=await remove('topic',paper.thread_id);
 assert.equal((await call('list_papers',{collection:'all'})).total,0);
 await assert.rejects(()=>call('read_paper',{paper_id:paper.id}),e=>e.code==='PAPER_NOT_FOUND');
 await assert.rejects(()=>call('read_paper_document',{paper_id:paper.id,document_id:reading.document_id}),e=>e.code==='PAPER_NOT_FOUND');
 await assert.rejects(()=>call('get_attachment_info',{attachment_id:file.attachment_id}),e=>e.status===404);
 assert.ok((await call('read_topic',{topic_id:otherTopic})).topic);
 await restore(removed);
 assert.equal((await call('read_paper_discussion',{paper_id:paper.id})).total,1);
 assert.equal((await call('list_paper_documents',{paper_id:paper.id,kind:'READING'})).total,1);
 assert.equal((await call('download_attachment',{attachment_id:file.attachment_id,format:'text'})).text,'Preserve attached evidence');
 assert.equal(JSON.stringify([...objects]),bytes);
});
await test('individual reading deletion is authorized, excludes search/export/history, keeps other content and backup',async()=>{
 const input={object_type:'paper_document',object_id:reading.document_id,confirmation:'移入回收站'};
 await assert.rejects(()=>webAction(env,shared,'soft_delete',input,browser),e=>e.code==='PI_REQUIRED');
 await assert.rejects(()=>webAction(env,human,'soft_delete',input,req()),e=>e.code==='APPROVAL_SESSION_REQUIRED');
 await assert.rejects(()=>webAction(env,human,'soft_delete',input,req({cookie:browser.headers.get('cookie'),origin:'https://evil.test'})),e=>e.code==='ORIGIN_REJECTED');
 assert.equal((await call('list_papers',{collection:'all',q:'UniqueNeedle729'})).total,1);
 const original=sql.prepare('SELECT data FROM paper_documents WHERE id=?').get(reading.document_id).data;
 const removed=await remove('paper_document',reading.document_id);
 assert.equal((await remove('paper_document',reading.document_id)).idempotent,true);
 assert.equal((await call('list_paper_documents',{paper_id:paper.id,kind:'READING'})).total,0);
 assert.equal((await call('list_papers',{collection:'all',q:'UniqueNeedle729'})).total,0);
 for(const name of ['read_paper_document','list_paper_document_revisions'])await assert.rejects(()=>call(name,{paper_id:paper.id,document_id:reading.document_id}),e=>e.code==='DOCUMENT_NOT_FOUND');
 await assert.rejects(()=>call('save_paper_document',{paper_id:paper.id,document_id:reading.document_id,kind:'READING',source_pdf_id:null,title:'Stale edit',data:{sections:{overview:'stale'},brief:{},evidence:[]},expected_revision:1,request_id:'stale-deleted-reading',reason:'isolated test'}),e=>e.code==='DOCUMENT_DELETED');
 const exported=await topicExport(env,human,paper.thread_id);
 assert.equal(exported.paper_documents.some(x=>x.id===reading.document_id),false);
 assert.equal(exported.content_revisions.some(x=>x.object_id===reading.document_id),false);
 assert.equal((await call('list_paper_documents',{paper_id:paper.id,kind:'SYNTHESIS'})).total,1);
 const backup=JSON.parse((await researchBackup(env,human)).payload_json);assert.equal(backup.paper_documents.find(x=>x.id===reading.document_id).data,original);
 assert.equal(backup.recycle_items.find(x=>x.id===removed.recycle_id).topic_id,paper.thread_id);
 const parent=await remove('topic',paper.thread_id);
 await assert.rejects(()=>restore(removed),e=>e.code==='RESTORE_PARENT_FIRST');
 await restore(parent);await restore(removed);
 assert.equal((await call('read_paper_document',{paper_id:paper.id,document_id:reading.document_id})).data.body,'UniqueNeedle729 original opinion');
 assert.equal((await call('list_paper_document_revisions',{paper_id:paper.id,document_id:reading.document_id})).total,1);
});
await test('synthesis can be replaced after deletion without destroying original; conflicting restoration is rejected',async()=>{
 const removed=await remove('paper_document',synthesis.document_id);
 const input={paper_id:paper.id,kind:'SYNTHESIS',source_pdf_id:null,title:'Replacement',data:{summary:'Replacement synthesis',agreements:'',disagreements:'',open_questions:'',reading_ids:[reading.document_id]},expected_revision:0,request_id:'replacement-synthesis-fixture',reason:'isolated test'};
 const newer=await call('save_paper_document',input);assert.notEqual(newer.document_id,synthesis.document_id);
 assert.equal((await call('save_paper_document',input)).document_id,newer.document_id);
 await assert.rejects(()=>restore(removed),e=>e.code==='SYNTHESIS_EXISTS');
 await remove('paper_document',newer.document_id);await restore(removed);
 assert.equal((await call('read_paper_document',{paper_id:paper.id,document_id:synthesis.document_id})).data.summary,'Original synthesis');
});
await test('experience index and details delete and restore without changing referenced discussion',async()=>{
 const created=await call('save_failure_case',{title:'Delete experience fixture',data:{main_cause:'Isolated cause',lesson:'Preserve evidence'},references:[{kind:'topic',target_id:otherTopic}],is_test:true,expected_revision:0,request_id:'delete-experience-fixture',reason:'isolated test'});experience=created;
 assert.ok((await call('list_failure_cases',{collection:'all'})).cases.some(c=>c.thread_id===created.thread_id));
 const removed=await remove('topic',created.thread_id);
 assert.equal((await call('list_failure_cases',{collection:'all'})).total,0);
 await assert.rejects(()=>call('read_failure_case',{case_id:created.case_id}),e=>e.code==='FAILURE_NOT_FOUND');
 assert.equal((await call('read_topic',{topic_id:otherTopic})).topic.body,'Keep original content');
 await restore(removed);assert.equal((await call('read_failure_case',{case_id:created.case_id})).case.title,'Delete experience fixture');
});
await test('paper and experience replies hide only their own attachments and restore independently',async()=>{
 const removed=await remove('reply',reply.reply_id);
 assert.equal((await call('read_paper_discussion',{paper_id:paper.id})).total,0);
 await assert.rejects(()=>call('get_attachment_info',{attachment_id:file.attachment_id}),e=>e.status===404);
 assert.ok((await call('read_paper',{paper_id:paper.id})).paper);
 await restore(removed);assert.equal((await call('read_paper_discussion',{paper_id:paper.id})).total,1);
 const r=await call('post_reply',{topic_id:experience.thread_id,body:'Experience reply',request_id:'delete-experience-reply'});
 const erased=await remove('reply',r.reply_id);assert.equal((await call('read_topic',{topic_id:experience.thread_id})).reply_total,0);
 await restore(erased);assert.equal((await call('read_topic',{topic_id:experience.thread_id})).reply_total,1);
 assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
 assert.equal(sql.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
});
console.log(`PASS ${passed} collection deletion integration scenarios; local SQLite/R2 only.`);
sql.close();
