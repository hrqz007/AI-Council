// Reading completion is a historical state transition, not a last-edited time.
// Exercise production tools against isolated real D1/R2; no live site or models.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=await import(wr.resolve('miniflare'));
fs.mkdirSync('.sites-runtime',{recursive:true});
const out=fs.mkdtempSync(path.resolve('.sites-runtime/paper-reading-completed-'));
for(const file of fs.readdirSync('lib').filter(name=>name.endsWith('.ts'))){
 const source=ts.transpileModule(fs.readFileSync('lib/'+file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from ['"](\.\/[^'"]+)['"]/g,"from '$1.mjs'");
 fs.writeFileSync(out+'/'+file.replace(/\.ts$/,'.mjs'),source);
}
const {authenticate,runTool}=await import(out+'/forum.mjs');
const {handleMcp}=await import(out+'/mcp.mjs');
fs.writeFileSync(out+'/reading-completed-component.mjs',ts.transpileModule(fs.readFileSync('components/paper-reading-completed.tsx','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText);
const {default:PaperReadingCompleted}=await import(out+'/reading-completed-component.mjs');
const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("isolated reading completion fixture")}}',compatibilityDate:'2026-05-22',d1Databases:['DB'],r2Buckets:['BUCKET'],outboundService:()=>{throw Error('Unexpected network in completion tests')}});
let passed=0;
const test=async(name,fn)=>{await fn();passed++;console.log('PASS '+name)};
try{
 const db=await mf.getD1Database('DB'),env={DB:db,BUCKET:await mf.getR2Bucket('BUCKET')};
 for(const file of fs.readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())for(const statement of fs.readFileSync('drizzle/'+file,'utf8').replace(/^\s*--(?!>).*$/gm,'').split('--> statement-breakpoint').map(value=>value.trim()).filter(Boolean))await db.exec(statement.replace(/\n/g,' '));
 const ownerHeaders={'oai-authenticated-user-id':'reading-time-local-owner',origin:'https://forum.test','sec-fetch-site':'same-origin'};
 const owner=await authenticate(new Request('https://forum.test/api/forum',{headers:ownerHeaders}),env,'web');
 const call=(name,args={},actor=owner)=>runTool(env,actor,name,args);
 let request=0;
 const editArgs=()=>({request_id:'reading-completion-edit-'+(++request),reason:'Isolated completion timestamp regression'});
 const clearRate=()=>db.prepare("DELETE FROM auth_attempts WHERE id LIKE 'write-rate:%'").run();
 const create=async(label,is_test=true)=>call('create_paper',{metadata:{title:'Reading timestamp fixture '+label},is_test,request_id:'reading-completion-create-'+label});
 const read=async(id)=>call('read_paper',{paper_id:id});
 const update=async(id,changes)=>{const p=(await read(id)).paper;return call('update_paper',{paper_id:id,expected_revision:p.revision,...editArgs(),...changes})};
 const assertTime=async(id,expected,collection='test',actor=owner)=>{
  const [list,detail,cards,card]=await Promise.all([
   call('list_papers',{collection,limit:50},actor),call('read_paper',{paper_id:id},actor),
   call('list_paper_cards',{collection,limit:50},actor),call('read_paper_card',{paper_id:id},actor)
  ]);
  const records=[list.papers.find(p=>p.id===id),detail.paper,cards.cards.find(p=>p.paper_id===id),card.card];
  for(let i=0;i<records.length;i++){assert.ok(records[i],'record available through reader '+i);assert.equal(records[i].reading_completed_at,expected,'reader '+i+' exposes historical completion');}
 };
 const history=async(id)=>call('list_paper_revisions',{paper_id:id,kind:'paper',limit:50});
 const pinTransition=async(id,revision,time)=>db.prepare("UPDATE content_revisions SET created_at=? WHERE object_type='paper' AND object_id=? AND revision=?").bind(time,id,revision).run();
 const T1='2026-11-08T16:07:59.093Z',T2='2026-11-09T04:15:27.123Z';
 let paper,firstCompletion,completionInput;

 await test('completion UI shows the correct Beijing date across midnight and handles missing/invalid/unfinished values',async()=>{
  const render=(state,completedAt)=>renderToStaticMarkup(createElement(PaperReadingCompleted,{state,completedAt}));
  const html=render('READ',T1);assert.match(html,/2026-11-09 00:07/);assert.match(html,/北京时间/);assert.match(html,/dateTime="2026-11-08T16:07:59.093Z"/i);
  for(const value of [null,undefined,'not-a-date'])assert.match(render('READ',value),/未记录/);
  for(const state of ['TO_READ','READING','NEEDS_MORE'])assert.equal(render(state,T1),'');
 });

 await test('all four read APIs expose null for an unfinished paper and the exact first completion transition after READ',async()=>{
  paper=await create('normal');await assertTime(paper.paper_id,null);
  await update(paper.paper_id,{reading_state:'READING'});await assertTime(paper.paper_id,null);
  const p=(await read(paper.paper_id)).paper;
  completionInput={paper_id:paper.paper_id,expected_revision:p.revision,reading_state:'READ',...editArgs()};
  firstCompletion=await call('update_paper',completionInput);
  const h=(await history(paper.paper_id)).revisions[0];assert.equal(h.before.reading_state,'READING');assert.equal(h.after.reading_state,'READ');
  assert.ok(!Number.isNaN(Date.parse(h.created_at)));
  await assertTime(paper.paper_id,h.created_at);
  // Fix the persisted event time to a historical cross-midnight fixture. No
  // production clock or application behavior is mocked.
  await pinTransition(paper.paper_id,firstCompletion.revision,T1);await assertTime(paper.paper_id,T1);
 });

 await test('idempotent retry, stale CAS and repeated READ do not manufacture another completion',async()=>{
  const countBefore=(await history(paper.paper_id)).total;
  assert.equal((await call('update_paper',completionInput)).idempotent,true);
  await assert.rejects(()=>call('update_paper',{...completionInput,...editArgs()}),error=>error.code==='REVISION_CONFLICT');
  assert.equal((await history(paper.paper_id)).total,countBefore);await assertTime(paper.paper_id,T1);
  await update(paper.paper_id,{reading_state:'READ'});
  const latest=(await history(paper.paper_id)).revisions[0];assert.equal(latest.before.reading_state,'READ');assert.equal(latest.after.reading_state,'READ');
  assert.notEqual(latest.created_at,T1);await assertTime(paper.paper_id,T1);
 });

 await test('metadata, reading report and short-card updates retain the completion time',async()=>{
  await update(paper.paper_id,{metadata:{title_zh:'时间测试：更正中文标题'}});
  const updated=(await read(paper.paper_id)).paper;assert.notEqual(updated.updated_at,T1);await assertTime(paper.paper_id,T1);
  await call('update_paper_reading',{paper_id:paper.paper_id,expected_revision:0,sections:{overview:'Later clarification of the existing interpretation.'},...editArgs()});
  assert.notEqual((await read(paper.paper_id)).reading.updated_at,T1);await assertTime(paper.paper_id,T1);
  const beforeCard=(await call('read_paper_card',{paper_id:paper.paper_id})).card;
  await call('save_paper_card',{paper_id:paper.paper_id,expected_revision:beforeCard.revision,expected_paper_revision:beforeCard.metadata_revision,data:{...beforeCard.data,question:'Later short-card wording clarification.'},...editArgs()});
  assert.notEqual((await call('read_paper_card',{paper_id:paper.paper_id})).card.updated_at,T1);await assertTime(paper.paper_id,T1);
 });

 await test('reopening completion clears its active date and completing again takes the latest transition',async()=>{
  await update(paper.paper_id,{reading_state:'NEEDS_MORE'});await assertTime(paper.paper_id,null);
  const second=await update(paper.paper_id,{reading_state:'READ'});await pinTransition(paper.paper_id,second.revision,T2);await assertTime(paper.paper_id,T2);
  await update(paper.paper_id,{metadata:{abstract:'An edit after the second completion.'}});await assertTime(paper.paper_id,T2);
  assert.equal((await history(paper.paper_id)).revisions.filter(r=>r.after.reading_state==='READ'&&r.before.reading_state!=='READ').length,2);
 });

 await test('legacy READ without trustworthy completion history stays null instead of borrowing unrelated timestamps',async()=>{
  await clearRate();const legacy=await create('legacy');
  await db.prepare("UPDATE papers SET reading_state='READ',updated_at=? WHERE id=?").bind(T2,legacy.paper_id).run();await assertTime(legacy.paper_id,null);
  const addRevision=async(type,before,after,revision)=>db.prepare('INSERT INTO content_revisions(id,write_token,object_type,object_id,topic_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,request_hash,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind('legacy-time-'+revision,'fixture-token',type,legacy.paper_id,legacy.paper.thread_id,revision,JSON.stringify(before),JSON.stringify(after),owner.id,owner.name,owner.method,'Historical fixture only','legacy-'+revision,T1).run();
  await addRevision('paper_reading',{reading_state:'READING'},{reading_state:'READ'},2);
  await addRevision('paper',{reading_state:'READ'},{reading_state:'READ',metadata:{title:'Later edit'}},3);
  await addRevision('paper',{}, {reading_state:'READ'},4);
  await addRevision('paper',{reading_state:'UNRECOGNIZED'}, {reading_state:'READ'},5);
  await addRevision('paper',{reading_state:'READING'}, {reading_state:'READ'},6);
  await db.prepare("UPDATE content_revisions SET after_content='malformed historical JSON' WHERE id='legacy-time-6'").run();
  await db.prepare('UPDATE papers SET revision=6 WHERE id=?').bind(legacy.paper_id).run();await assertTime(legacy.paper_id,null);
  await update(legacy.paper_id,{reading_state:'TO_READ'});await assertTime(legacy.paper_id,null);
 });

 await test('authentication, test isolation and deleted-paper boundaries remain intact',async()=>{
  const research=await create('research',false),closed=await update(research.paper_id,{reading_state:'READ'});await pinTransition(research.paper_id,closed.revision,T1);
  await assertTime(research.paper_id,T1,'research');
  assert.ok(!(await call('list_paper_cards',{collection:'test'})).cards.some(c=>c.paper_id===research.paper_id));
  assert.ok(!(await call('list_papers',{collection:'research'})).papers.some(p=>p.id===paper.paper_id));
  const scoped={...owner,testOnly:true};await assertTime(paper.paper_id,T2,'test',scoped);
  for(const tool of ['read_paper','read_paper_card'])await assert.rejects(()=>call(tool,{paper_id:research.paper_id},scoped),error=>error.code==='PAPER_NOT_FOUND');
  for(const [tool,args] of [['read_paper',{paper_id:paper.paper_id}],['read_paper_card',{paper_id:paper.paper_id}],['list_papers',{collection:'test'}],['list_paper_cards',{collection:'test'}]])await assert.rejects(()=>call(tool,args,{...owner,permissions:[]}),error=>error.code==='SCOPE_DENIED');
  const response=await handleMcp(new Request('https://forum.test/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'read_paper',arguments:{paper_id:paper.paper_id}}})}),env);assert.equal(response.status,401);
  await db.prepare('UPDATE topics SET deleted_at=? WHERE id=?').bind(T2,research.paper.thread_id).run();
  for(const tool of ['read_paper','read_paper_card'])await assert.rejects(()=>call(tool,{paper_id:research.paper_id}),error=>error.code==='PAPER_NOT_FOUND');
  assert.ok(!(await call('list_paper_cards',{collection:'research'})).cards.some(c=>c.paper_id===research.paper_id));
  assert.ok(!(await call('list_papers',{collection:'research'})).papers.some(p=>p.id===research.paper_id));
 });
 console.log('TOTAL '+passed+' READING COMPLETION GROUPS PASSED (isolated real D1/R2; no production writes)');
}finally{await mf.dispose();}
