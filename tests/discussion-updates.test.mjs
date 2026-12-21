// Isolated real-handler integration tests. No production writes, network or paid API calls.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import ts from 'typescript';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
fs.mkdirSync('.sites-runtime',{recursive:true});
const out=fs.mkdtempSync(path.resolve('.sites-runtime/budget-backup-'));
for(const name of fs.readdirSync('lib').filter(n=>n.endsWith('.ts'))){
 const compiled=ts.transpileModule(fs.readFileSync('lib/'+name,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'");
 fs.writeFileSync(out+'/'+name.replace(/\.ts$/,'.mjs'),compiled);
}
const {authenticate,runTool,webAction,hash}=await import(out+'/forum.mjs');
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

// No network is used by any of these real handlers.
globalThis.fetch=async()=>{throw new Error('UNEXPECTED_NETWORK_CALL')};
const {toolsList}=await import(out+'/mcp.mjs');
const {discussionTool,threadReadState}=await import(out+'/discussion-updates.mjs');
const open=(a,input)=>runTool(env,a,'open_discussion_reader',input);
const read=(a,reader,extra={})=>runTool(env,a,'read_discussion_updates',{reader_id:reader.reader_id,...extra});
const ack=(a,reader,page)=>runTool(env,a,'acknowledge_discussion_updates',{reader_id:reader.reader_id,delivery_id:page.delivery_id});
const drain=async(a,reader)=>{const all=[];for(let i=0;i<100;i++){const p=await read(a,reader,{limit:2});all.push(...p.updates);await ack(a,reader,p);if(!p.has_more)return all}throw Error('Unbounded feed')};
const topic=await call('create_topic',{title:'Incremental discussion',body:'Original topic',category_id:'general',request_id:'delta-main-topic'});
const r1=await call('post_reply',{topic_id:topic.topic_id,body:'First evidence',request_id:'delta-main-reply1'});
const reader=await open(shared,{request_id:'delta-main-reader',topic_id:topic.topic_id});
await test('reader creation is idempotent, has immutable scope, and never impersonates a label',async()=>{
 assert.equal((await open(shared,{request_id:'delta-main-reader',topic_id:topic.topic_id})).reader_id,reader.reader_id);
 await assert.rejects(()=>open(shared,{request_id:'delta-main-reader',label:'AgentB'}),e=>e.code==='IDEMPOTENCY_CONFLICT');
 assert.match(reader.identity_scope,/共享账号/);
 const outsider={...shared,id:'another-authenticated-account'};
 await assert.rejects(()=>read(outsider,reader),e=>e.code==='READER_NOT_FOUND');
 await assert.rejects(()=>read({...shared,permissions:[]},reader),e=>e.code==='SCOPE_DENIED');
});
await test('reading without acknowledgment replays; paginated receipt advances only consumed range',async()=>{
 const first=await read(shared,reader,{limit:1});const again=await read(shared,reader,{limit:1});
 assert.deepEqual(first.updates,again.updates);assert.equal(first.has_more,true);
 assert.equal(sql.prepare('SELECT cursor FROM discussion_readers WHERE id=?').get(reader.reader_id).cursor,0);
 await assert.rejects(()=>ack(shared,reader,{delivery_id:'invented-delivery'}),e=>e.code==='DELIVERY_NOT_FOUND');
 await ack(shared,reader,first);assert.equal((await ack(shared,reader,first)).idempotent,true);
 const rest=await drain(shared,reader);assert.ok(rest.some(x=>x.object_id===r1.reply_id));
 assert.equal((await read(shared,reader)).updates.length,0);
});
const reader2=await open(shared,{request_id:'delta-independent-session',topic_id:topic.topic_id,label:'AgentA'});
await test('shared-account sessions and authenticated agents have independent cursors',async()=>{
 assert.ok((await read(shared,reader2)).updates.length>0);
 const independent={...shared,id:'agent:AgentB',name:'AgentB',role:'AGENT',method:'agent-key:fixture'};
 const r=await open(independent,{request_id:'delta-main-reader',topic_id:topic.topic_id});assert.notEqual(r.reader_id,reader.reader_id);
 const foreignDelivery=await read(shared,reader2);await assert.rejects(()=>ack(independent,r,{delivery_id:foreignDelivery.delivery_id}),e=>e.code==='DELIVERY_NOT_FOUND');
});
let r2;
await test('new reply arriving between delivery and acknowledgment remains unread',async()=>{
 const before=await read(shared,reader);
 r2=await call('post_reply',{topic_id:topic.topic_id,body:'Arrived concurrently',request_id:'delta-concurrent-reply'});
 await ack(shared,reader,before);
 const after=await read(shared,reader);assert.ok(after.updates.some(x=>x.object_id===r2.reply_id));await ack(shared,reader,after);
});
await test('older reply edits and deletions appear without reloading unchanged bodies',async()=>{
 await call('update_reply',{reply_id:r1.reply_id,expected_revision:1,body:'Corrected old evidence',reason:'Fix factual typo',request_id:'delta-edit-reply'});
 const p=await read(shared,reader);assert.equal(p.updates.length,1);assert.equal(p.updates[0].object_id,r1.reply_id);assert.equal(p.updates[0].data.body,'Corrected old evidence');await ack(shared,reader,p);
 const deleted=await remove('reply',r1.reply_id);const d=await read(shared,reader);assert.ok(d.updates.some(x=>x.object_id===r1.reply_id&&x.operation==='delete'&&!x.data));await ack(shared,reader,d);
 await restore(deleted);const restored=await read(shared,reader);assert.ok(restored.updates.some(x=>x.object_id===r1.reply_id&&x.state==='current'));await ack(shared,reader,restored);
});
let attachment;
await test('attachments retain message ownership and metadata changes are incremental',async()=>{
 attachment=await call('upload_attachment',{topic_id:topic.topic_id,reply_id:r2.reply_id,filename:'delta-evidence.txt',text_content:'Verified content',request_id:'delta-evidence-file'});
 const p=await read(shared,reader);const f=p.updates.find(x=>x.object_id===attachment.attachment_id);assert.equal(f.data.reply_id,r2.reply_id);assert.ok(!JSON.stringify(f).includes('object_key'));await ack(shared,reader,p);
 await call('update_attachment_metadata',{attachment_id:attachment.attachment_id,expected_revision:1,description:'Corrected label',request_id:'delta-edit-attachment',reason:'Clarify evidence'});
 const next=await read(shared,reader);assert.equal(next.updates[0].data.description,'Corrected label');await ack(shared,reader,next);
});
await test('out of order receipts cannot skip unread objects',async()=>{
 const short=await read(shared,reader2,{limit:1}),long=await read(shared,reader2,{limit:5});await ack(shared,reader2,short);
 await assert.rejects(()=>ack(shared,reader2,long),e=>e.code==='CURSOR_CHANGED');
 const rest=await drain(shared,reader2);assert.ok(rest.some(x=>x.object_id===attachment.attachment_id));
});
await test('expired receipt cannot advance a cursor',async()=>{
 const p=await read(shared,reader2);sql.prepare("UPDATE discussion_deliveries SET expires_at='2000-01-01' WHERE id=?").run(p.delivery_id);
 await assert.rejects(()=>ack(shared,reader2,p),e=>e.code==='DELIVERY_EXPIRED');
});
await test('summary coverage is explicit and newer replies or old edits remain pending',async()=>{
 let summary=await call('read_summary',{topic_id:topic.topic_id});assert.equal(summary.coverage.known,false);
 const cover=summary.coverage.latest_sequence;
 await call('post_reply',{topic_id:topic.topic_id,body:'Arrives while summary is being edited',request_id:'delta-new-for-summary'});
 await call('update_summary',{topic_id:topic.topic_id,expected_revision:0,content:{latest_decision:'Evidence from /?topic='+topic.topic_id+'&reply='+r1.reply_id},covered_event_seq:cover,reason:'Summarize reviewed discussion',request_id:'delta-summary-first'});
 summary=await call('read_summary',{topic_id:topic.topic_id});assert.equal(summary.coverage.new_replies,1);assert.ok(summary.coverage.pending_changes>=1);assert.equal(summary.summary.covered_event_seq,cover);
 await call('update_summary',{topic_id:topic.topic_id,expected_revision:1,content:{next_steps:'Read new evidence'},reason:'Only clarify next step',request_id:'delta-summary-second'});
 assert.equal((await call('read_summary',{topic_id:topic.topic_id})).summary.covered_event_seq,cover);
 await assert.rejects(()=>call('update_summary',{topic_id:topic.topic_id,expected_revision:2,content:{},covered_event_seq:999999,reason:'Wrong future position',request_id:'delta-summary-rejected'}),e=>e.code==='INVALID_COVERAGE');
 await call('update_reply',{reply_id:r1.reply_id,expected_revision:2,body:'Second correction',reason:'Another correction',request_id:'delta-edit-second'});
 const changed=await call('read_summary',{topic_id:topic.topic_id});assert.equal(changed.coverage.new_replies,1);assert.ok(changed.coverage.pending_changes>=2);
});
await test('workbench marks only the displayed frontier and separates responses and waiting topics',async()=>{
 let w=await webAction(env,human,'workbench',{filter:'unread'},req());assert.ok(w.topics.some(x=>x.id===topic.topic_id));
 const row=w.topics.find(x=>x.id===topic.topic_id);
 const response=await runTool(env,shared,'post_reply',{topic_id:topic.topic_id,body:'Directly responding to Owner',reply_to_id:r2.reply_id,attribution:'AgentB',request_id:'delta-response-owner'});
 await webAction(env,human,'mark_topic_read',{topic_id:topic.topic_id,through_sequence:row.latest_sequence},req());
 w=await webAction(env,human,'workbench',{filter:'replies'},req());const changed=w.topics.find(x=>x.id===topic.topic_id);assert.equal(changed.replies_to_me,1);assert.equal(changed.first_unread_reply_id,response.reply_id);
 await assert.rejects(()=>webAction(env,shared,'workbench',{},req()),e=>e.code==='PI_REQUIRED');
 await call('update_task_status',{topic_id:topic.topic_id,expected_revision:1,status:'WAITING_FOR_OWNER',assignee:'AgentB',next_actor:'Owner',reason:'Choose a direction'});
 assert.ok((await webAction(env,human,'workbench',{filter:'waiting'},req())).topics.some(x=>x.id===topic.topic_id));
});
await test('all-topic streams exclude tests and preserve deletion tombstones',async()=>{
 const tests=await call('create_topic',{title:'Hidden test',body:'Should not leak',is_test:true,category_id:'general',request_id:'delta-hidden-test'});
 const all=await open(shared,{request_id:'delta-all-reader'});const initial=await drain(shared,all);assert.ok(!initial.some(x=>x.topic_id===tests.topic_id));
 const deleted=await remove('topic',topic.topic_id);const d=await read(shared,all);assert.ok(d.updates.some(x=>x.topic_id===topic.topic_id&&x.operation==='delete'));assert.ok(!d.updates.some(x=>x.data?.body));await ack(shared,all,d);
 assert.ok(!(await webAction(env,human,'workbench',{filter:'all'},req())).topics.some(x=>x.id===topic.topic_id));
 await restore(deleted);assert.ok((await read(shared,all)).updates.some(x=>x.topic_id===topic.topic_id&&x.state==='current'));
});
await test('MCP discovery includes the new contract, coverage and unchanged attachment guidance',async()=>{
 for(const n of ['open_discussion_reader','read_discussion_updates','acknowledge_discussion_updates'])assert.ok(toolsList.find(x=>x.name===n));
 assert.ok(toolsList.find(x=>x.name==='update_summary').inputSchema.properties.covered_event_seq);
 assert.ok(toolsList.find(x=>x.name==='upload_attachment'));
});
await test('research backup restores journal and summary frontier exactly without generating duplicate events',async()=>{
 const backup=await researchBackup(env,human),tables=JSON.parse(backup.payload_json);assert.equal(backup.format,'owner-research-backup-v15');
 const dir=out+'/journal-backup';fs.mkdirSync(dir);fs.mkdirSync(dir+'/files');fs.writeFileSync(dir+'/research.json',JSON.stringify(backup));
 for(const f of backup.files){const record=tables.attachments.find(x=>x.id===f.id);fs.writeFileSync(dir+'/files/'+f.id,objects.get(record.object_key))}
 const destination=out+'/journal-restored';const result=JSON.parse(execFileSync('python3',['clients/restore_backup.py',dir,'--destination',destination],{encoding:'utf8'}));assert.equal(result.production_modified,false);
 const restored=new DatabaseSync(destination+'/research.sqlite');assert.deepEqual(restored.prepare('SELECT * FROM discussion_events ORDER BY seq').all(),sql.prepare('SELECT * FROM discussion_events ORDER BY seq').all());
 assert.equal(restored.prepare('SELECT covered_event_seq FROM topic_summaries WHERE topic_id=?').get(topic.topic_id).covered_event_seq,tables.topic_summaries.find(x=>x.topic_id===topic.topic_id).covered_event_seq);
 assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM discussion_readers').get().n,0);
 const before=restored.prepare('SELECT MAX(seq) AS n FROM discussion_events').get().n;restored.prepare('UPDATE replies SET body=? WHERE id=?').run('After restore update',r1.reply_id);assert.ok(restored.prepare('SELECT MAX(seq) AS n FROM discussion_events').get().n>before);restored.close();
});
await test('bounded legacy indexing resumes and preserves writes made during bootstrap',async()=>{
 const legacy=new DatabaseSync(':memory:');legacy.exec('PRAGMA foreign_keys=ON');const migrations=fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort();for(const f of migrations.filter(f=>!f.startsWith('0025_')))legacy.exec(fs.readFileSync('drizzle/'+f,'utf8'));
 legacy.prepare('INSERT INTO users(id,name,role,created_at) VALUES (?,?,?,?)').run('legacy-user','Owner','PI','2026-01-01');legacy.prepare('INSERT INTO categories VALUES (?,?,?)').run('general','General','test');
 legacy.prepare('INSERT INTO topics(id,title,body,category_id,author_id,attribution,created_at,updated_at,request_hash) VALUES (?,?,?,?,?,?,?,?,?)').run('legacy-topic','Before upgrade','Preserve me','general','legacy-user','Owner','2026-01-01','2026-01-01','legacy-topic');
 legacy.prepare('INSERT INTO tasks(topic_id,status,assignee,next_actor,updated_at) VALUES (?,?,?,?,?)').run('legacy-topic','PROPOSED','AgentB','','2026-01-01');
 const insert=legacy.prepare('INSERT INTO replies(id,topic_id,author_id,attribution,body,created_at,request_hash) VALUES (?,?,?,?,?,?,?)');for(let i=0;i<601;i++)insert.run('legacy-'+i,'legacy-topic','legacy-user','Owner','Historical evidence '+i,'2026-01-01','request-'+i);
 legacy.exec(fs.readFileSync('drizzle/0025_discussion_workbench.sql','utf8'));assert.equal(legacy.prepare('SELECT COUNT(*) AS n FROM discussion_events').get().n,0);
 class LegacyStatement{constructor(q){this.q=q;this.args=[]}bind(...args){this.args=args;return this}async first(){return legacy.prepare(this.q).get(...this.args)||null}async all(){return {results:legacy.prepare(this.q).all(...this.args)}}async run(){const r=legacy.prepare(this.q).run(...this.args);return {meta:{changes:Number(r.changes)}}}}
 const env2={DB:{prepare:q=>new LegacyStatement(q),async batch(stmts){legacy.exec('BEGIN');try{const results=[];for(const s of stmts)results.push(await s.run());legacy.exec('COMMIT');return results}catch(e){legacy.exec('ROLLBACK');throw e}}}};
 const {ensureDiscussionIndex}=await import(out+'/discussion-updates.mjs');assert.equal(await ensureDiscussionIndex(env2),false);assert.equal(legacy.prepare("SELECT COUNT(*) AS n FROM discussion_events WHERE object_type='reply'").get().n,250);
 insert.run('concurrent-legacy','legacy-topic','legacy-user','Owner','Written during indexing','2026-10-18','concurrent-legacy');assert.equal(await ensureDiscussionIndex(env2),false);assert.equal(await ensureDiscussionIndex(env2),true);assert.equal(await ensureDiscussionIndex(env2),true);
 assert.equal(legacy.prepare("SELECT COUNT(*) AS n FROM discussion_events WHERE object_type='reply'").get().n,602);assert.equal(legacy.prepare("SELECT COUNT(*) AS n FROM discussion_events WHERE object_id='concurrent-legacy'").get().n,1);legacy.close();
});
await test('classification changes clear former scopes and bootstrap newly visible replies',async()=>{
 const t=await call('create_topic',{title:'Scope transition',body:'Visible first',category_id:'general',request_id:'delta-scope-topic'});
 const reply=await call('post_reply',{topic_id:t.topic_id,body:'Child evidence',request_id:'delta-scope-reply'});const stream=await open(shared,{request_id:'delta-scope-reader'});await drain(shared,stream);
 await call('update_topic',{topic_id:t.topic_id,expected_revision:1,is_test:true,reason:'Move to tests',request_id:'delta-scope-test'});
 let page=await read(shared,stream);assert.ok(page.updates.some(x=>x.topic_id===t.topic_id&&x.state==='deleted'));await ack(shared,stream,page);
 await call('update_topic',{topic_id:t.topic_id,expected_revision:2,is_test:false,reason:'Return to discussion',request_id:'delta-scope-daily'});
 const updates=await drain(shared,stream);assert.ok(updates.some(x=>x.object_id===reply.reply_id&&x.data?.body==='Child evidence'));
});
console.log(`${passed} discussion upgrade integration groups passed; no production writes or model calls.`);
