// Isolated SQLite + real handlers, plus actual React markup; no browser or paid API.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
fs.mkdirSync('.sites-runtime',{recursive:true});
const out=fs.mkdtempSync(path.resolve('.sites-runtime/precautions-'));
for(const name of fs.readdirSync('lib').filter(n=>n.endsWith('.ts'))){
 const s=ts.transpileModule(fs.readFileSync('lib/'+name,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'");
 fs.writeFileSync(out+'/'+name.replace(/\.ts$/,'.mjs'),s);
}
const {authenticate,runTool,webAction}=await import(out+'/forum.mjs');
const {handleMcp}=await import(out+'/mcp.mjs');
const {EXPERIMENT_PRECAUTIONS:info,EXPERIMENT_PRECAUTIONS_GUIDE}=await import(out+'/experiment-precautions-info.mjs');
const {experimentPrecautionsHint}=await import(out+'/experiment-precautions.mjs');
const {PROTOCOL_TOPIC}=await import(out+'/protocol.mjs');
const sql=new DatabaseSync(out+'/isolated.sqlite');sql.exec('PRAGMA foreign_keys=ON');
for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sql.exec(fs.readFileSync('drizzle/'+f,'utf8'));
class Statement{
 constructor(q){this.q=q;this.args=[]}bind(...args){this.args=args;return this}
 async first(){return sql.prepare(this.q).get(...this.args)||null}
 async all(){return {results:sql.prepare(this.q).all(...this.args)}}
 async run(){const r=sql.prepare(this.q).run(...this.args);return {success:true,meta:{changes:Number(r.changes)}}}
}
const env={DB:{prepare:q=>new Statement(q),async batch(stmts){sql.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(/^SELECT/i.test(s.q.trim())?await s.all():await s.run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}}};
const req=(headers={})=>new Request('https://forum.test/api/forum',{method:'POST',headers:{origin:'https://forum.test',...headers}});
const human=await authenticate(req({'oai-authenticated-user-id':'precautions-test-owner'}),env,'web');
const shared=await authenticate(req({'oai-authenticated-user-id':'precautions-test-owner'}),env,'mcp');
function seed(id,title,body){
 sql.prepare("INSERT INTO topics(id,title,category_id,author_id,attribution,body,created_at,updated_at,is_test,request_hash) VALUES (?,?,'review',?,'Owner',?,'2026-10-19','2026-10-19',0,?)").run(id,title,human.id,body,'fixture-'+id);
 sql.prepare("INSERT INTO tasks(topic_id,status,assignee,next_actor,revision,updated_at) VALUES (?,'PROPOSED','Owner','',1,'2026-10-19')").run(id);
}
let passed=0;async function test(label,fn){await fn();passed++;console.log('PASS '+label)}
await test('missing post is explicit; no invented body or implicit creation',async()=>{
 const r=await experimentPrecautionsHint(env,shared);assert.equal(r.available,false);assert.equal(r.content_revision,null);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM topics').get().n,0);
});
seed(info.topic_id,'Editable experiment checklist','Version one: preserve original evidence.');
seed(PROTOCOL_TOPIC,'Original official protocol','Keep this official body unchanged.');
await test('board and normal topic APIs discover one live pinned post without duplicating its body',async()=>{
 const listing=await runTool(env,shared,'list_failure_cases',{});
 assert.equal(listing.experiment_precautions.available,true);assert.equal(listing.experiment_precautions.pinned,true);
 assert.equal(listing.experiment_precautions.content_revision,1);assert.equal(listing.experiment_precautions.body,undefined);
 const r=await runTool(env,shared,info.read_with.tool,info.read_with.arguments);
 assert.equal(r.topic.body,'Version one: preserve original evidence.');assert.equal(r.edit_permissions.topic,false);
 assert.equal(r.experiment_precautions.sha256,listing.experiment_precautions.sha256);
});
await test('normal editing advances the version and discovery hash while preserving revision history',async()=>{
 const before=await experimentPrecautionsHint(env,human);
 await webAction(env,human,'update_topic',{topic_id:info.topic_id,body:'Version two: validate the final request entry.',expected_revision:1,request_id:'precautions-test-edit',reason:'Refine reusable advice'},req());
 const after=await experimentPrecautionsHint(env,shared);assert.equal(after.content_revision,2);assert.notEqual(after.sha256,before.sha256);
 const read=await runTool(env,shared,'read_topic',{topic_id:info.topic_id});assert.match(read.topic.body,/Version two/);
 const history=await webAction(env,human,'list_revisions',{object_type:'topic',object_id:info.topic_id},req());
 assert.ok(JSON.stringify(history).includes('Version one: preserve original evidence.'));
});
await test('MCP initialization and quick start require the independent post without changing official text',async()=>{
 const init=await handleMcp(new Request('https://forum.test/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26'}})}),env);
 assert.ok((await init.json()).result.instructions.includes(EXPERIMENT_PRECAUTIONS_GUIDE));
 const r=await runTool(env,shared,'get_team_protocol',{});
 assert.equal(r.protocol.body,'Keep this official body unchanged.');assert.ok(r.quick_start.includes(EXPERIMENT_PRECAUTIONS_GUIDE));
 assert.equal(r.experiment_precautions.content_revision,2);
});
await test('test-only and no-read credentials cannot obtain the production post',async()=>{
 assert.equal((await experimentPrecautionsHint(env,{...shared,testOnly:true})).available,false);
 await assert.rejects(()=>runTool(env,{...shared,testOnly:true},'read_topic',{topic_id:info.topic_id}),e=>e.status===404);
 await assert.rejects(()=>experimentPrecautionsHint(env,{...shared,permissions:[]}),e=>e.status===403);
});
await test('deletion reports unavailable and restoration retains the edited post and its version',async()=>{
 const pin='isolated-'+crypto.randomUUID();await webAction(env,human,'setup_pin',{pin},req());
 const unlocked=await webAction(env,human,'unlock_approval',{pin},req());const browser=req({cookie:unlocked.headers.get('set-cookie').split(';')[0]});
 const removed=await webAction(env,human,'soft_delete',{object_type:'topic',object_id:info.topic_id,confirmation:'移入回收站'},browser);
 assert.equal((await experimentPrecautionsHint(env,shared)).available,false);
 await webAction(env,human,'restore_trash',{recycle_id:removed.recycle_id},browser);
 const r=await experimentPrecautionsHint(env,shared);assert.equal(r.available,true);assert.equal(r.content_revision,2);
});

// Render the actual parent/sidebar and board. Child widgets are stubbed only;
// the links, pinned placement, labels and section selection are real components.
fs.writeFileSync(out+'/ui.mjs',`import React from 'react';
export default ()=>null;
export const WorkspaceIcon=()=>null,WorkspaceOverview=()=>null,WorkspaceStarters=()=>null,DeleteAction=()=>null,UploadPicker=()=>null,MarkdownEditor=()=>null;
export const useUploadQueue=()=>({items:[],clear(){}}),useReplyDraft=()=>({});
export const date=v=>v,api=()=>{throw Error('SSR must not request data')};`);
for(const name of ['forum','failure-library']){
 let s=ts.transpileModule(fs.readFileSync('components/'+name+'.tsx','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 s=s.replace(/from '(@\/lib\/[^']+)'/g,(_,p)=>"from './"+p.slice(6)+".mjs'");
 s=s.replace(/from '(\.\/[^']+)'/g,(_,p)=>p.endsWith('.mjs')?"from '"+p+"'":"from './ui.mjs'");
 s=s.replaceAll("from './forum-client.mjs'","from './ui.mjs'");
 fs.writeFileSync(out+'/'+name+'-ui.mjs',s);
}
await test('sidebar is a canonical index link that discards stale case and section parameters',async()=>{
 const {default:Forum}=await import(out+'/forum-ui.mjs');const markup=renderToStaticMarkup(React.createElement(Forum));
 const link=[...markup.matchAll(/<a\b[^>]*href="([^\"]+)"[^>]*>[\s\S]*?<\/a>/g)].find(m=>m[0].includes('实验失败与经验'));
 assert.ok(link);assert.match(link[0],/href="\/\?view=failures&amp;section=index"/);
 const target=new URL('/?view=failures&section=index','https://forum.test/?failure=old&reply=old');assert.equal(target.searchParams.has('failure'),false);assert.equal(target.searchParams.has('reply'),false);
});
await test('actual board puts the pinned post before case content and exposes a dedicated tab',async()=>{
 const {default:Board}=await import(out+'/failure-library-ui.mjs');const markup=renderToStaticMarkup(React.createElement(Board,{participants:['Owner','AgentB']}));
 assert.ok(markup.indexOf('failure-pinned-post')<markup.indexOf('failure-intro'));
 assert.match(markup,/实验前必读/);assert.match(markup,/阅读置顶帖/);assert.match(markup,/section=precautions/);
});
console.log(`${passed} experiment precautions and navigation groups passed; isolated handlers and React markup only.`);
