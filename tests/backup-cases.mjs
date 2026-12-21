export async function backupCases(c){
 const {test,assert,sql,env,req,human,shared,agentb,pin,webAction,authenticate,objects,out,fs,createHash,execFileSync}=c;
 const {backupRoute,BACKUP_LIMITS}=await import(out+'/backups.mjs'),{backupSource}=await import(out+'/backup-source.generated.mjs');
 const e={...env,ASSETS:{async fetch(req){return new Response(fs.readFileSync('public'+new URL(req.url).pathname))}},BUCKET:{async get(key){const b=objects.get(key);return b?{size:b.length,body:new Response(b).body}:null}}};
 const request=(action,token,params={},data)=>new Request('https://forum.test/api/backups?'+new URLSearchParams({action,...params}),{method:data?'POST':'GET',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
 const call=async(action,token,params={},data)=>(await backupRoute(request(action,token,params,data),e)).json();
 let key,other,browser,snapshot;const sourceSha=backupSource.sha256;
 await test('site secret handoff is owner-unlocked, origin-bound, uncached and never reissues backup keys',async()=>{
  const secret='test-only-site-access-'+crypto.randomUUID(),runtime={...e,BACKUP_SITE_ACCESS_TOKEN:secret},action='prepare_backup_site_access_handoff';
  const before=JSON.stringify(sql.prepare('SELECT * FROM backup_keys ORDER BY id').all());
  for(const actor of [shared,agentb])await assert.rejects(()=>webAction(runtime,actor,action,{},req()),x=>x.code==='PI_REQUIRED');
  await assert.rejects(()=>webAction(runtime,human,action,{},req()),x=>x.code==='APPROVAL_SESSION_REQUIRED');
  const unlock=await webAction(runtime,human,'unlock_approval',{pin},req());const cookie=unlock.headers.get('set-cookie').split(';')[0],unlocked=req({cookie});
  await assert.rejects(()=>webAction(runtime,human,action,{},req({cookie,origin:'https://evil.test'})),x=>x.code==='ORIGIN_REJECTED');
  await assert.rejects(()=>webAction(runtime,human,action,{},req({cookie,'sec-fetch-site':'cross-site'})),x=>x.code==='ORIGIN_REJECTED');
  await assert.rejects(()=>webAction(e,human,action,{},unlocked),x=>x.code==='SITE_ACCESS_HANDOFF_UNAVAILABLE');
  const response=await webAction(runtime,human,action,{},unlocked);assert.match(response.headers.get('cache-control'),/no-store/);assert.equal(response.headers.get('referrer-policy'),'no-referrer');
  const result=await response.json();assert.equal(result.token,secret);assert.equal(result.key,'FORUM_SITE_ACCESS_TOKEN');assert.equal(result.clear_after_seconds,60);
  assert.equal(result.allowed_domain,'forum.test');
  const status=await webAction(runtime,human,'backup_status',{},req());assert.equal(status.site_access_handoff_ready,true);assert.ok(!JSON.stringify(status).includes(secret));
  assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM audit_logs').all()).includes(secret));assert.equal(JSON.stringify(sql.prepare('SELECT * FROM backup_keys ORDER BY id').all()),before);
  const {runTool}=await import(out+'/forum.mjs');for(const actor of [shared,agentb])await assert.rejects(()=>runTool(runtime,actor,action,{}));
  assert.ok(!fs.readFileSync('lib/mcp.ts','utf8').includes(action));
  const stored=sql.prepare('SELECT token_hash FROM approval_sessions WHERE actor_id=? ORDER BY created_at DESC LIMIT 1').get(human.id);
  sql.prepare('UPDATE approval_sessions SET expires_at=? WHERE token_hash=?').run('2000-01-01T00:00:00Z',stored.token_hash);
  await assert.rejects(()=>webAction(runtime,human,action,{},unlocked),x=>x.code==='APPROVAL_SESSION_REQUIRED');
 });
 await test('backup grant requires independent browser verification and rejects shared OAuth/Agent/CSRF',async()=>{
  for(const actor of [shared,agentb])await assert.rejects(()=>webAction(e,actor,'issue_backup_key',{label:'test'},req()),x=>x.code==='PI_REQUIRED');
  await assert.rejects(()=>webAction(e,human,'issue_backup_key',{label:'test'},req()),x=>x.code==='APPROVAL_SESSION_REQUIRED');
  const r=await webAction(e,human,'unlock_approval',{pin},req());browser=req({cookie:r.headers.get('set-cookie').split(';')[0]});
  await assert.rejects(()=>webAction(e,human,'issue_backup_key',{label:'test'},req({cookie:browser.headers.get('cookie'),origin:'https://evil.test'})),x=>x.code==='ORIGIN_REJECTED');
  key=await webAction(e,human,'issue_backup_key',{label:'AgentB backup QA'},browser);other=await webAction(e,human,'issue_backup_key',{label:'Another backup QA'},browser);
 });
 await test('backup credential cannot become PI or call existing business/MCP auth',async()=>{
  for(const channel of ['web','api','mcp'])await assert.rejects(()=>authenticate(req({Authorization:'Bearer '+key.token,'oai-authenticated-user-id':'owner-test'}),e,channel),x=>x.code==='BACKUP_SCOPE_ONLY');
  await assert.rejects(()=>call('status',null),x=>x.code==='BACKUP_CREDENTIAL_REQUIRED');
  await assert.rejects(()=>call('status','hf_'+crypto.randomUUID()),x=>x.code==='BACKUP_CREDENTIAL_REQUIRED');
  await assert.rejects(()=>call('status','opaque-network-placeholder-not-substituted'),x=>x.code==='BACKUP_CREDENTIAL_REQUIRED');
  await assert.rejects(()=>call('status','hb_'+'0'.repeat(64)),x=>x.code==='BACKUP_CREDENTIAL_INVALID');
  const status=await webAction(e,human,'backup_status',{},req());assert.ok(!JSON.stringify(status).includes(key.token));assert.equal(status.source.sha256,sourceSha);
 });
 await test('source endpoint delivers the real matching archive privately and rejects mismatched versions',async()=>{
  const r=await backupRoute(request('source',key.token,{sha256:sourceSha}),e),b=Buffer.from(await r.arrayBuffer());assert.equal(createHash('sha256').update(b).digest('hex'),sourceSha);assert.equal(b.length,backupSource.size_bytes);assert.match(r.headers.get('cache-control'),/private/);
  await assert.rejects(()=>backupRoute(request('source',key.token,{sha256:'0'.repeat(64)}),e),x=>x.code==='SOURCE_VERSION_CHANGED');
 });
 await test('hosting migration ledger is classified explicitly, with evidence and no data mutation',async()=>{
  // Fixture schemas exercise classification; they do not assert the provider's exact schema.
  sql.exec("CREATE TABLE _cf_KV(key TEXT PRIMARY KEY,value BLOB); CREATE TABLE __appgarden_migrations(id TEXT PRIMARY KEY,applied_at TEXT); INSERT INTO __appgarden_migrations VALUES ('migration-fixture','2026-10-18')");
  const before=sql.prepare('SELECT * FROM __appgarden_migrations').all(),audits=sql.prepare('SELECT * FROM audit_logs ORDER BY id').all();
  const status=await call('status',key.token);assert.equal(status.coverage.ok,true);
  assert.deepEqual(status.coverage.counts,{total:73,exported:45,excluded:25,system:3,unknown:0});
  assert.ok(status.coverage.system.includes('__appgarden_migrations'));assert.ok(!status.coverage.exported.includes('__appgarden_migrations'));
  const detail=status.coverage.system_details.find(t=>t.name==='__appgarden_migrations');assert.match(detail.reason,/迁移执行账本/);assert.equal(detail.columns[0].name,'id');
  assert.ok(status.coverage.exported.includes('audit_logs'));assert.deepEqual(sql.prepare('SELECT * FROM audit_logs ORDER BY id').all(),audits);
  sql.exec('CREATE TABLE __appgarden_migrations_extra(id TEXT PRIMARY KEY,body TEXT)');
  try{
   const blocked=await call('status',key.token);assert.equal(blocked.coverage.ok,false);assert.deepEqual(blocked.coverage.unknown,['__appgarden_migrations_extra']);
   await assert.rejects(()=>call('create',key.token,{}, {request_id:'unknown-platform-prefix',expected_source_sha256:sourceSha,client_version:87}),x=>x.code==='BACKUP_COVERAGE_INCOMPLETE');
   const audit=sql.prepare("SELECT detail FROM audit_logs WHERE event='BACKUP_COVERAGE_REJECTED' ORDER BY created_at DESC LIMIT 1").get();
   assert.deepEqual(JSON.parse(audit.detail).unknown,['__appgarden_migrations_extra']);
   assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM backup_runs WHERE request_id='unknown-platform-prefix'").get().n,0);
   for(const row of audits)assert.deepEqual(sql.prepare('SELECT * FROM audit_logs WHERE id=?').get(row.id),row);
  }finally{sql.exec('DROP TABLE __appgarden_migrations_extra')}
  assert.deepEqual(sql.prepare('SELECT * FROM __appgarden_migrations').all(),before);
 });
 await test('future table omissions and outdated clients block snapshots before any copy',async()=>{
  const before=sql.prepare('SELECT COUNT(*) AS n FROM backup_runs').get().n;
  await assert.rejects(()=>call('create',key.token,{}, {request_id:'old-client-rejected',expected_source_sha256:sourceSha}),x=>x.code==='BACKUP_CLIENT_UPDATE_REQUIRED');
  sql.exec('CREATE TABLE future_business_notes(id TEXT PRIMARY KEY,body TEXT)');
  try{
   const status=await call('status',key.token);assert.equal(status.coverage.ok,false);assert.deepEqual(status.coverage.unknown,['future_business_notes']);
   await assert.rejects(()=>call('create',key.token,{}, {request_id:'unclassified-rejected',expected_source_sha256:sourceSha,client_version:87}),x=>x.code==='BACKUP_COVERAGE_INCOMPLETE');
  }finally{sql.exec('DROP TABLE future_business_notes')}
  sql.exec('ALTER TABLE reply_favorites RENAME TO renamed_favorites');
  try{assert.deepEqual((await call('status',key.token)).coverage.missing,['reply_favorites'])}finally{sql.exec('ALTER TABLE renamed_favorites RENAME TO reply_favorites')}
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM backup_runs').get().n,before);
  const {runTool}=await import(out+'/forum.mjs');const workflow=await runTool(e,shared,'get_backup_workflow',{});
  assert.equal(workflow.minimum_client_version,87);assert.equal(workflow.access.browser_login_required,false);assert.equal(workflow.access.status_action,'status');const {coverage:liveCoverage,...guide}=workflow;const liveStatus=await call('status',key.token);assert.deepEqual(liveStatus.workflow,guide);assert.deepEqual(liveStatus.coverage,liveCoverage);assert.equal(workflow.source.sha256,sourceSha);assert.ok(!JSON.stringify(workflow).includes(key.token));
 });
 const original=sql.prepare('SELECT id,body FROM replies ORDER BY id LIMIT 1').get();
 const insert=sql.prepare('INSERT INTO replies(id,topic_id,author_id,attribution,body,created_at,request_hash) VALUES (?,?,?,?,?,?,?)');
 const topic=sql.prepare('SELECT id FROM topics LIMIT 1').get().id;
 // More than the old 10 MiB limit, isolated in the local test database only.
 for(let i=0;i<230;i++)insert.run('backup-large-'+i,topic,human.id,'QA',('evidence-'+i+' ').padEnd(48000,'x'),'2026-10-13','backup-large-'+i);
 await test('transaction snapshot exceeds old 10 MiB cap, excludes secrets and is idempotent',async()=>{
  snapshot=await call('create',key.token,{}, {request_id:'backup-real-fixture',expected_source_sha256:sourceSha,client_version:87});assert.ok(snapshot.snapshot.snapshot_bytes>10*1024*1024);assert.equal(snapshot.format,'owner-portable-backup-v16');
  assert.equal(snapshot.coverage.ok,true);assert.equal(snapshot.coverage.snapshot_at,snapshot.snapshot.created_at);assert.equal(snapshot.coverage.exported.length,45);assert.ok(snapshot.coverage.excluded.includes('agent_reads'));assert.ok(snapshot.coverage.system.includes('__appgarden_migrations'));assert.ok(snapshot.coverage.system_details.some(t=>t.name==='__appgarden_migrations'));assert.deepEqual(JSON.parse(sql.prepare('SELECT coverage_json FROM backup_runs WHERE id=?').get(snapshot.snapshot.id).coverage_json).schema,snapshot.coverage&&Object.fromEntries(Object.entries(snapshot.coverage).filter(([k])=>!['files','snapshot_at'].includes(k))));
  const again=await call('create',key.token,{}, {request_id:'backup-real-fixture',expected_source_sha256:sourceSha,client_version:87});assert.equal(again.snapshot.id,snapshot.snapshot.id);
  const names=snapshot.tables.map(x=>x.name);assert.ok(!names.includes('settings'));assert.ok(!names.includes('backup_keys'));assert.ok(names.includes('paper_translation_chunks'));assert.ok(names.includes('paper_annotations'));
  assert.ok(!sql.prepare('SELECT payload FROM backup_records WHERE backup_id=?').all(snapshot.snapshot.id).some(x=>x.payload.includes(key.token)||x.payload.includes(pin)));
 });
 const fixture=out+'/backup-http-fixture';fs.rmSync(fixture,{recursive:true,force:true});fs.mkdirSync(fixture+'/pages',{recursive:true});fs.mkdirSync(fixture+'/files',{recursive:true});
 await test('fixed pages retain original replies despite concurrent edits and preserve full row counts',async()=>{
  sql.prepare('UPDATE replies SET body=? WHERE id=?').run('Changed after snapshot',original.id);
  let after=0,total=0,found=false;const pages=[];
  // The fixture has thousands of index rows. Simulate a paced client without waiting real minutes.
  const realNow=Date.now;let clientClock=realNow();Date.now=()=>clientClock;try{
  do{if(pages.length&&pages.length%100===0)clientClock+=60001;const p=await call('records',key.token,{id:snapshot.snapshot.id,after:String(after)});assert.equal(createHash('sha256').update(p.payload_json).digest('hex'),p.payload_sha256);const records=JSON.parse(p.payload_json);total+=records.length;assert.ok(records.length<=40);for(const r of records)if(r.table_name==='replies'&&r.row_key===original.id){assert.equal(JSON.parse(r.payload).body,original.body);found=true}fs.writeFileSync(fixture+'/pages/'+after+'.json',JSON.stringify(p));pages.push(p);after=p.next_after}while(after!==null);
  }finally{Date.now=realNow}
  assert.equal(total,snapshot.snapshot.row_count);assert.ok(found);sql.prepare('UPDATE replies SET body=? WHERE id=?').run(original.body,original.id);
  fs.writeFileSync(fixture+'/manifest-remote.json',JSON.stringify(snapshot));fs.writeFileSync(fixture+'/source-info.json',JSON.stringify(snapshot.source));fs.writeFileSync(fixture+'/source.tar.gz',fs.readFileSync('public'+backupSource.asset_path));
 });
 await test('snapshot file membership, raw SHA, incomplete files and key isolation are enforced',async()=>{
  const rows=sql.prepare("SELECT payload FROM backup_records WHERE backup_id=? AND table_name='attachments'").all(snapshot.snapshot.id).map(x=>JSON.parse(x.payload));
  for(const f of rows.filter(f=>f.state==='READY')){const r=await backupRoute(request('file',key.token,{id:snapshot.snapshot.id,file_id:f.id}),e),bytes=Buffer.from(await r.arrayBuffer());assert.equal(bytes.length,f.size_bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),f.sha256);fs.writeFileSync(fixture+'/files/'+f.id,bytes)}
  await assert.rejects(()=>call('manifest',other.token,{id:snapshot.snapshot.id}),x=>x.code==='BACKUP_NOT_FOUND');
  await assert.rejects(()=>call('file',key.token,{id:snapshot.snapshot.id,file_id:'file_nonexistent'}),x=>x.code==='BACKUP_FILE_NOT_FOUND');
  const pending=rows.find(f=>f.state!=='READY');if(pending)await assert.rejects(()=>call('file',key.token,{id:snapshot.snapshot.id,file_id:pending.id}),x=>x.code==='FILE_NOT_READY');
 });
 await test('snapshot limits atomically roll back incomplete copies without touching research',async()=>{
  const before=sql.prepare('SELECT COUNT(*) AS n FROM backup_records').get().n,limit=BACKUP_LIMITS.metadata_bytes;BACKUP_LIMITS.metadata_bytes=1;
  try{await assert.rejects(()=>call('create',other.token,{}, {request_id:'backup-force-too-large',expected_source_sha256:sourceSha,client_version:87}),x=>x.code==='BACKUP_SNAPSHOT_FAILED')}finally{BACKUP_LIMITS.metadata_bytes=limit}
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM backup_records').get().n,before);assert.equal(sql.prepare('SELECT body FROM replies WHERE id=?').get(original.id).body,original.body);
 });
 await test('actual Python client verifies source/data/files and restores SQLite/SQL in a new copy',async()=>{
  const result=execFileSync('python3',['tests/backup_client_test.py',fixture],{encoding:'utf8'});assert.match(result,/BACKUP_CLIENT_TESTS_PASS/);
 });
 await test('client report cannot overstate file count; report origin stays explicit',async()=>{
  await assert.rejects(()=>call('report',key.token,{id:snapshot.snapshot.id},{manifest_sha256:'a'.repeat(64),files_verified:9999,local_restore_pass:true}),x=>x.code==='REPORT_FILE_COUNT_MISMATCH');
  const n=sql.prepare("SELECT COUNT(*) AS n FROM backup_records WHERE backup_id=? AND table_name='attachments' AND json_extract(payload,'$.state')='READY'").get(snapshot.snapshot.id).n;
  await call('report',key.token,{id:snapshot.snapshot.id},{manifest_sha256:'a'.repeat(64),files_verified:n,local_restore_pass:true});const run=(await webAction(e,human,'backup_status',{},req())).runs.find(r=>r.id===snapshot.snapshot.id);assert.equal(run.client_report.evidence_origin,'authenticated_client_report');assert.equal(run.client_report.github_readback_pass,false);
 });
 await test('revocation immediately blocks all backup requests; no credential reaches audit',async()=>{
  await webAction(e,human,'revoke_backup_key',{key_id:key.key_id},browser);await assert.rejects(()=>call('status',key.token),x=>x.code==='BACKUP_CREDENTIAL_INVALID');
  const logs=JSON.stringify(sql.prepare('SELECT * FROM audit_logs').all());assert.ok(!logs.includes(key.token));assert.ok(!logs.includes(pin));
 });
 await test('expired backup cleanup leaves READY files and research history untouched',async()=>{
  const saved=sql.prepare("SELECT id,sha256,state FROM attachments ORDER BY id").all();sql.prepare("UPDATE backup_runs SET expires_at='2000-01-01' WHERE id=?").run(snapshot.snapshot.id);
  const newRun=await call('create',other.token,{}, {request_id:'backup-after-expiry',expected_source_sha256:sourceSha,client_version:87});assert.notEqual(newRun.snapshot.id,snapshot.snapshot.id);assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM backup_records WHERE backup_id=?').get(snapshot.snapshot.id).n,0);assert.deepEqual(sql.prepare('SELECT id,sha256,state FROM attachments ORDER BY id').all(),saved);
  await assert.rejects(()=>call('records',other.token,{id:newRun.snapshot.id,after:'-1'}));
 });
}
