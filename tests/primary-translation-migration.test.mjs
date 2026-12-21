// Exercise the upgrade against records created with the previous release.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const db=new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
const upgrade='0033_primary_pdf_translation_events.sql';
for(const name of readdirSync('drizzle').filter(name=>name.endsWith('.sql')&&name<upgrade).sort())
 db.exec(readFileSync('drizzle/'+name,'utf8'));
const migrate=()=>db.exec(readFileSync('drizzle/'+upgrade,'utf8'));
const cutoff='2026-11-03', created='2026-11-04', policy='new-papers-luna-batch-v1';
db.exec("INSERT INTO users(id,name,role,created_at) VALUES('owner','owner','PI','2026'); INSERT INTO categories VALUES('research','research','research')");
db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run('paper_auto_translation_v87',
 JSON.stringify({enabled:true,enabled_since:cutoff,revision:1,policy}));

function source(id,{date=created,size=22491423,internal=false,test=false,state='READY',job='blocked'}={}){
 const topic='topic-'+id, file='file-'+id, digest='sha-'+id;
 db.prepare("INSERT INTO topics(id,title,category_id,author_id,attribution,body,is_test,created_at,updated_at,request_hash) VALUES (?,?,'research','owner','owner','',?,?,?,?)").run(topic,id,Number(test),date,date,id);
 db.prepare("INSERT INTO papers(id,thread_id,metadata,created_by,created_at,updated_at,request_hash) VALUES (?,?,'{}','owner',?,?,?)").run(id,topic,date,date,id);
 db.prepare("INSERT INTO attachments(id,topic_id,uploader_id,filename,mime_type,size_bytes,sha256,state,object_key,created_at,expires_at,request_hash) VALUES (?,?,'owner','paper.pdf','application/pdf',?,?,?,?,?,?,?)").run(file,topic,size,digest,state,file,date,date,id);
 db.prepare('UPDATE papers SET primary_pdf_id=? WHERE id=?').run(file,id);
 if(internal)db.prepare("INSERT INTO paper_cards(id,data,metadata_revision,revision,updated_by,updated_at) VALUES (?, ?,1,1,'owner',?)").run(id,JSON.stringify({record_kind:'INTERNAL_REPORT'}),date);
 if(job==='none')return;
 const jid='pat_'+id;
 const run=job==='linked'?'run-'+id:null;
 if(job==='orphan'||run)db.prepare("INSERT INTO openai_translation_runs(id,created_by,request_hash,mode,model,config,created_at,updated_at) VALUES (?,'owner',?,'BATCH','gpt-6-luna',?,?,?)")
  .run('run-'+id,id,JSON.stringify({automatic_job_id:jid}),date,date);
 db.prepare("INSERT INTO paper_auto_translations(id,paper_id,file_id,source_sha256,policy,enabled_since,policy_revision,run_id,state,error_code,failures,created_at,updated_at) VALUES (?,?,?,?,?,?,1,?,'BLOCKED',?,1,?,?)")
  .run(jid,id,file,digest,policy,cutoff,run,job==='corrupt'?'STORED_CHECKSUM_MISMATCH':'FILE_READ_LIMIT',date,date);
}
source('alma');source('max',{size:100000000});source('under-old',{size:20971520});source('over',{size:100000001});
source('linked',{job:'linked'});source('orphan',{job:'orphan'});source('corrupt',{job:'corrupt'});
source('old',{job:'none',date:'2025'});source('test',{job:'none',test:true});source('internal',{job:'none',internal:true});source('missed',{job:'none'});
const states=()=>db.prepare('SELECT paper_id,id,state,run_id,error_code FROM paper_auto_translations ORDER BY paper_id').all();
migrate();
const rows=states();
assert.deepEqual(rows.filter(r=>r.state==='QUEUED').map(r=>r.paper_id),['alma','max','missed']);
assert.equal(rows.find(r=>r.paper_id==='alma').id,'pat_alma');
assert.equal(rows.find(r=>r.paper_id==='linked').run_id,'run-linked');
for(const id of ['over','under-old','orphan','linked','corrupt'])assert.equal(rows.find(r=>r.paper_id===id).state,'BLOCKED');
for(const id of ['old','test','internal'])assert.ok(!rows.some(r=>r.paper_id===id));
migrate();assert.deepEqual(states(),rows);
assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
console.log('PASS migration revives only previously size-blocked, unsent, eligible PDFs; eligible missed events are recovered exactly once.');
