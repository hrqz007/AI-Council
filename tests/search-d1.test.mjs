// Real D1 regression: ordinary SQLite does not enforce the production compound limit.
// All fixtures are isolated; no production data, credentials or network calls.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=await import(wr.resolve('miniflare'));
fs.mkdirSync('.sites-runtime',{recursive:true});
const out=fs.mkdtempSync(path.resolve('.sites-runtime/search-d1-'));
for(const name of fs.readdirSync('lib').filter(n=>n.endsWith('.ts'))){
 const js=ts.transpileModule(fs.readFileSync('lib/'+name,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'");
 fs.writeFileSync(out+'/'+name.replace(/\.ts$/,'.mjs'),js);
}
const {searchTool}=await import(out+'/knowledge-search.mjs');
const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("isolated test")}}',compatibilityDate:'2026-05-22',d1Databases:['DB'],outboundService:()=>{throw Error('Unexpected network request')}});
try{
 const db=await mf.getD1Database('DB'),actor={permissions:['read'],testOnly:false};
 for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort()){
  const sql=fs.readFileSync('drizzle/'+f,'utf8').replace(/^\s*--(?!>).*$/gm,'');
  for(const statement of sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.exec(statement.replace(/\n/g,' '));
 }
 // Prove this runtime catches the original failure; a plain SQLite test does not.
 await assert.rejects(()=>db.prepare(Array.from({length:11},(_,i)=>'SELECT '+i).join(' UNION ALL ')).all(),/too many terms/);
 const time='2026-10-27T00:00:00Z';
 const insert=async(table,row)=>db.prepare('INSERT INTO '+table+'('+Object.keys(row).join(',')+') VALUES ('+Object.keys(row).map(()=>'?').join(',')+')').bind(...Object.values(row)).run();
 await insert('users',{id:'u',name:'Isolated',role:'AGENT',created_at:time});
 for(const id of ['a','b'])await insert('categories',{id,name:id,description:'test'});
 for(const [id,category_id,is_test,deleted_at] of [['t','a',0,null],['other','b',0,null],['test','a',1,null],['deleted','a',0,time]])await insert('topics',{id,title:'needle 中文 '+id,category_id,author_id:'u',attribution:'test',body:'needle body',is_test,deleted_at,created_at:time,updated_at:time,request_hash:id});
 for(let i=0;i<23;i++)await insert('replies',{id:'r'+String(i).padStart(2,'0'),topic_id:'t',author_id:'u',attribution:'test',body:'needle body '+i+' literal_10%',created_at:time,request_hash:'r'+i});
 await insert('courses',{id:'c',topic_id:'t',title:'needle course',description:'中文',created_at:time,updated_at:time});
 await insert('course_lessons',{id:'lesson',course_id:'c',title:'needle lesson',description:'中文',position:1,created_at:time,updated_at:time});
 await insert('papers',{id:'p',thread_id:'t',metadata:JSON.stringify({title:'needle paper',authors:[]}),created_by:'u',created_at:time,updated_at:time,request_hash:'p'});
 await insert('paper_documents',{id:'d',paper_id:'p',kind:'READING',title:'needle document',data:'中文正文',attribution:'test',created_by:'u',auth_method:'isolated',identity_scope:'test',created_at:time,updated_by:'u',updated_at:time});
 await insert('attachments',{id:'f',topic_id:'t',reply_id:'r00',uploader_id:'u',filename:'needle.txt',mime_type:'text/plain',size_bytes:12,sha256:'a'.repeat(64),state:'READY',object_key:'isolated',created_at:time,expires_at:time,request_hash:'f'});
 await insert('attachment_text_pages',{id:'fp',attachment_id:'f',sha256:'a'.repeat(64),page:1,body:'needle 中文正文'});
 const call=(args={},who=actor)=>searchTool({DB:db},who,'search_forum',{q:'needle',...args});
 const full=await call({limit:50});assert.equal(full.results.length,31);assert.equal(full.next_offset,null);
 const kinds=['topic','reply','summary','paper','document','translation','course','attachment','failure'];
 const individual=(await Promise.all(kinds.map(kind=>call({kind,limit:50})))).flatMap(r=>r.results);
 const key=r=>r.kind+':'+r.id;assert.deepEqual(new Set(full.results.map(key)),new Set(individual.map(key)));
 let offset=0,pages=[];do{const r=await call({limit:4,offset});pages.push(...r.results);offset=r.next_offset}while(offset!==null);
 assert.deepEqual(pages,full.results);assert.equal(new Set(pages.map(key)).size,pages.length);
 assert.equal((await call({offset:31})).results.length,0);
 const filtered=await call({category_id:'b'});assert.deepEqual(filtered.results.map(x=>x.topic_id),['other']);
 assert.ok((await call({category_id:'a',limit:50})).results.every(x=>x.topic_id==='t'));
 assert.equal((await call({q:'literal_10%',limit:50})).results.length,23);
 assert.equal((await call({q:'%notwildcard%'})).results.length,0);
 assert.ok((await call({q:'中文',limit:50})).results.some(x=>x.id==='f:1'));
 assert.ok(full.results.every(x=>!['test','deleted'].includes(x.topic_id)));
 assert.ok((await call({include_tests:true,limit:50})).results.some(x=>x.topic_id==='test'));
 assert.ok((await call({include_tests:true},{...actor,testOnly:true})).results.every(x=>x.topic_id==='test'));
 await assert.rejects(()=>call({}, {permissions:[]}),e=>e.code==='SCOPE_DENIED');
 await db.prepare("UPDATE replies SET deleted_at=? WHERE id='r00'").bind(time).run();
 assert.ok(!(await call({kind:'attachment'})).results.length);
 console.log('PASS real D1: legacy limit reproduced; all-kind search, individual-kind parity, stable pagination, category binds, literal wildcards, Chinese, deletion and authorization isolation.');
}finally{await mf.dispose()}
