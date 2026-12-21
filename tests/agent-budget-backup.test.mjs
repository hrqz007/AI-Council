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

// Run the existing portable backup roundtrip against the v9 ledger schema.
const topic=await call('create_topic',{title:'Budget backup fixture',body:'Test',category_id:'research',is_test:true,request_id:'budget-backup-topic'});
const reply=await call('post_reply',{topic_id:topic.topic_id,body:'Preserve this reply',request_id:'budget-backup-reply'});
await call('upload_attachment',{topic_id:topic.topic_id,reply_id:reply.reply_id,filename:'fixture.txt',text_content:'Financial backup bytes',request_id:'budget-backup-file'});
sql.prepare('INSERT INTO agent_usage VALUES (?,?,?,?,?,?,?)').run('usage-fixture','private-run-not-backed-up','2026-10','2026-10-18T00:00:00Z',10000,3804,'SETTLED');
const {backupCases}=await import('./backup-cases.mjs');await backupCases({test,assert,sql,env,req,human,shared,agentb:{...shared,role:'AGENT'},pin,webAction,authenticate,objects,out,fs,createHash,execFileSync});
console.log(`${passed} portable backup groups passed; isolated database and mocked network only.`);
