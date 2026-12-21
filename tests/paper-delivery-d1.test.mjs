// Real D1/R2 archival regression. All data is isolated; no paid APIs or live credentials.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import ts from 'typescript';
const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=await import(wr.resolve('miniflare'));
fs.mkdirSync('.sites-runtime',{recursive:true});const out=fs.mkdtempSync(path.resolve('.sites-runtime/archive-d1-'));
for(const f of fs.readdirSync('lib').filter(x=>x.endsWith('.ts')))fs.writeFileSync(out+'/'+f.replace(/\.ts$/,'.mjs'),ts.transpileModule(fs.readFileSync('lib/'+f,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'"));
const {authenticate,runTool}=await import(out+'/forum.mjs'),{handleMcp}=await import(out+'/mcp.mjs'),{PAPER_SECTIONS}=await import(out+'/paper-contracts.mjs');
const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("test")}}',compatibilityDate:'2026-05-22',d1Databases:['DB'],r2Buckets:['BUCKET'],outboundService:()=>{throw Error('Unexpected outbound request')}});
try{
 const db=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('BUCKET'),env={DB:db,BUCKET:bucket};
 for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())for(const sql of fs.readFileSync('drizzle/'+f,'utf8').replace(/^\s*--(?!>).*$/gm,'').split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.exec(sql.replace(/\n/g,' '));
 const req=new Request('https://forum.test/api/forum',{headers:{'oai-authenticated-user-id':'archive-fixture'}}),human=await authenticate(req,env,'web'),shared=await authenticate(req,env,'mcp');
 const {PROTOCOL_TOPIC}=await import(out+'/protocol.mjs');
 await db.prepare('INSERT INTO topics(id,title,category_id,author_id,attribution,body,is_test,created_at,updated_at,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(PROTOCOL_TOPIC,'Isolated protocol','research',human.id,'test','Isolated fixture',1,'2026-10-27','2026-10-27','archive-protocol').run();
 const call=async(name,args)=>{await db.prepare("DELETE FROM auth_attempts WHERE id LIKE 'write-rate:%'").run();const r=await handleMcp(new Request('https://forum.test/mcp',{method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-id':'archive-fixture'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})}),env);const b=await r.json();assert.equal(r.status,200);assert.equal(b.result?.isError,false,JSON.stringify(b));return b.result.structuredContent};
 const paper=await call('create_paper',{metadata:{title:'【系统测试】归档全流程'},is_test:true,request_id:'archive-d1-paper'}),pid=paper.paper_id,topic=paper.paper.upload_topic_id;
 const reply=await call('post_paper_reply',{paper_id:pid,body:'【系统测试】不含科研内容',request_id:'archive-d1-reply'});
 const doc=await PDFDocument.create();doc.addPage().drawText('Isolated archival fixture');const bytes=await doc.save(),sha=createHash('sha256').update(bytes).digest('hex'),fid='file_archived1',time=new Date().toISOString();
 await bucket.put('archive-pdf',bytes);await db.prepare("INSERT INTO attachments(id,topic_id,uploader_id,filename,mime_type,size_bytes,sha256,state,object_key,created_at,expires_at,ready_at,request_hash) VALUES (?,?,?,'source.pdf','application/pdf',?,?,'READY','archive-pdf',?,?,?,'archive-source')").bind(fid,topic,shared.id,bytes.length,sha,time,time,time).run();
 await call('link_paper_attachment',{paper_id:pid,attachment_id:fid,role:'PDF',make_primary:true,expected_revision:1,reason:'isolated fixture',request_id:'archive-d1-link'});
 const data={sections:Object.fromEntries(Object.keys(PAPER_SECTIONS).map(k=>[k,('【系统测试】'+k+' 中文九章原文。').repeat(90)])),brief:{one_liner:'仅测试归档，不含科学结论'},evidence:Array.from({length:36},(_,i)=>({id:'ev'+i,file_id:fid,page:1,section:'test',explanation:'隔离证据结构测试 '+i,verification:'UNVERIFIED'}))};
 const jsonFile=await call('upload_attachment',{topic_id:topic,reply_id:reply.reply_id,filename:'reading.json',text_content:JSON.stringify(data),request_id:'archive-d1-json'});
 const args={paper_id:pid,kind:'READING',title:'独立九章测试',source_pdf_id:fid,expected_revision:0,reason:'isolated fixture',request_id:'archive-d1-doc-json',data_file_id:jsonFile.attachment_id};
 const saved=await call('save_paper_document',args);assert.equal(saved.revision,1);assert.equal((await call('save_paper_document',args)).idempotent,true);
 const inline=await call('save_paper_document',{...args,data_file_id:undefined,data,request_id:'archive-d1-doc-inline'});assert.equal(inline.revision,1);
 const compact=await call('save_paper_document',{...args,data_file_id:undefined,data:{sections:data.sections},request_id:'archive-d1-doc-compact'});assert.equal(compact.revision,1);
 for(const [section,body] of Object.entries(data.sections))assert.equal((await call('read_paper_document',{paper_id:pid,document_id:saved.document_id,section})).data.body,body);
 assert.equal((await call('read_paper_document',{paper_id:pid,document_id:saved.document_id,section:'evidence',limit:30})).data.total,36);
 const route=await runTool(env,human,'save_paper_route',{collection:'test',data:{title:'隔离概念路线'},expected_revision:0,reason:'test',request_id:'archive-d1-route'});
 const card={paper_id:pid,expected_revision:0,expected_paper_revision:2,reason:'isolated fixture',request_id:'archive-d1-card',data:{question:'隔离测试问题',method:'原始PDF与九章持久化',contribution:'验证工程流程',model_settings:'未调用模型',task_evidence:'36条隔离证据',boundaries:'不是研究结论',unverified:'无科学复核',record_kind:'EXTERNAL_PAPER',curation_state:'CURATED',entry_state:'ARCHIVED',review_state:'NOT_REVIEWED',provenance:'系统测试',paper_version:'fixture-v1',source_pdf_id:fid,route_ids:[route.id]}};
 assert.equal((await call('read_paper_card',{paper_id:pid})).card.can_edit,true);await call('save_paper_card',card);assert.equal((await call('save_paper_card',card)).idempotent,true);
 const readCard=(await call('read_paper_card',{paper_id:pid})).card;assert.equal(readCard.revision,1);assert.equal(readCard.fixed_version.source_sha256,sha);assert.equal(readCard.data.method,card.data.method);
 await assert.rejects(()=>runTool(env,shared,'save_paper_card',{...card,request_id:'archive-d1-stale'}),e=>e.code==='REVISION_CONFLICT');
 await assert.rejects(()=>runTool(env,shared,'save_paper_card',{...card,expected_revision:1,expected_paper_revision:999,request_id:'archive-d1-stale-paper'}),e=>e.code==='REVISION_CONFLICT');
 const before=(await call('get_attachment_info',{attachment_id:fid})).attachment;
 // Force the final audit write to fail: association and audit must roll back together.
 await db.exec("CREATE TRIGGER archive_reject_audit BEFORE INSERT ON audit_logs WHEN NEW.event='ATTACHMENT_LINKED' BEGIN SELECT RAISE(ABORT, 'archive audit fault injection'); END");
 await assert.rejects(()=>runTool(env,shared,'attach_to_reply',{attachment_id:fid,reply_id:reply.reply_id}),/archive audit fault injection/);
 assert.equal((await db.prepare('SELECT reply_id FROM attachments WHERE id=?').bind(fid).first()).reply_id,null,'audit failure must not leave a committed attachment association');
 await db.exec('DROP TRIGGER archive_reject_audit');
 await call('attach_to_reply',{attachment_id:fid,reply_id:reply.reply_id});await call('attach_to_reply',{attachment_id:fid,reply_id:reply.reply_id});
 assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE event='ATTACHMENT_LINKED'").first()).n,1,'same association must not add duplicate change audits');
 const after=(await call('get_attachment_info',{attachment_id:fid})).attachment;assert.equal(after.reply_id,reply.reply_id);assert.equal(after.metadata_revision,2);for(const k of ['size_bytes','sha256','filename','created_at'])assert.equal(after[k],before[k]);
 assert.equal((await call('list_attachments',{topic_id:topic,reply_id:reply.reply_id})).total,2);assert.equal((await call('read_paper',{paper_id:pid})).paper.primary_pdf_id,fid);assert.equal((await call('list_paper_documents',{paper_id:pid,kind:'READING'})).total,3);
 const other=await call('create_paper',{metadata:{title:'【系统测试】另一论文'},is_test:true,request_id:'archive-d1-other-paper'}),otherReply=await call('post_paper_reply',{paper_id:other.paper_id,body:'other',request_id:'archive-d1-other-reply'});
 await assert.rejects(()=>runTool(env,shared,'attach_to_reply',{attachment_id:fid,reply_id:otherReply.reply_id}),e=>e.code==='REPLY_TOPIC_MISMATCH');
 await assert.rejects(()=>runTool(env,shared,'save_paper_document',{...args,paper_id:other.paper_id,data_file_id:undefined,data,request_id:'archive-d1-wrong-source'}),e=>e.code==='PAPER_FILE_MISMATCH');
 await assert.rejects(()=>runTool(env,{...shared,id:'another-principal'},'save_paper_document',{...args,document_id:saved.document_id,expected_revision:1,request_id:'archive-d1-other-owner'}),e=>e.code==='DOCUMENT_EDIT_DENIED');
 await assert.rejects(()=>runTool(env,human,'save_paper_document',{...args,document_id:saved.document_id,expected_revision:0,request_id:'archive-d1-stale-doc'}),e=>e.code==='REVISION_CONFLICT');
 assert.equal((await call('list_paper_document_revisions',{paper_id:pid,document_id:saved.document_id})).total,1);assert.equal((await call('list_paper_index_revisions',{kind:'paper_card',object_id:pid})).total,1);
 assert.equal(createHash('sha256').update(Buffer.from(await (await bucket.get('archive-pdf')).arrayBuffer())).digest('hex'),sha);

 const {deliverPaper,allRoutes}=await import('../../clients/paper_delivery.mjs'.replace('../../','../'));
 const rawCall=async(name,args)=>{await db.prepare("DELETE FROM auth_attempts WHERE id LIKE 'write-rate:%'").run();return runTool(env,human,name,args)};
 await rawCall('update_paper',{paper_id:pid,reader:'Owner',expected_revision:2,request_id:'delivery-reader-set',reason:'隔离负责人'});
 await rawCall('update_paper_reading',{paper_id:pid,...data,source_pdf_id:fid,expected_revision:0,request_id:'delivery-main-nine',reason:'隔离九章正文'});
 // Complete body with a deliberately absent card is still a reading achievement.
 await db.prepare('DELETE FROM paper_route_members WHERE paper_id=?').bind(pid).run();
 await db.prepare('DELETE FROM paper_cards WHERE id=?').bind(pid).run();
 let check=await rawCall('check_paper_delivery',{paper_id:pid});
 assert.equal(check.checks.find(c=>c.key==='reading').complete,true);assert.ok(check.missing.includes('card'));assert.equal(check.responsible_reader,'Owner');
 assert.equal((await rawCall('read_paper',{paper_id:pid})).reading.sections.filter(c=>c.available).length,9);
 const notes={source_status:'PDF_ARCHIVED',expected_reply_id:reply.reply_id,required_attachment_ids:[jsonFile.attachment_id]};
 const existingInput={paper_id:pid,run_id:'delivery-existing-route',collection:'test',reading:{...data,source_pdf_id:fid},card:{...card.data},route_id:route.id,reply_id:reply.reply_id,source_notes:notes,required_attachment_ids:[jsonFile.attachment_id],set_representative:true};
 const delivered=await deliverPaper(rawCall,existingInput);assert.equal(delivered.card.data.contribution,card.data.contribution);assert.equal(delivered.delivery.status,'STRUCTURALLY_COMPLETE');
 const docsBefore=(await rawCall('list_paper_documents',{paper_id:pid,kind:'READING'})).total;
 const repeated=await deliverPaper(rawCall,existingInput);assert.equal((await rawCall('list_paper_documents',{paper_id:pid,kind:'READING'})).total,docsBefore);assert.equal(repeated.document_id,delivered.document_id);
 // The second complete executable flow creates, associates and then assigns a representative.
 const newInput={...existingInput,run_id:'delivery-new-route',route_id:undefined,document_id:delivered.document_id,new_route:{title:'隔离动作结果核验路线',group:'隔离可靠性',description:'测试智能体动作回执与目标结果差异的概念索引，不含科研结论',problem:'怎样区分动作成功和目标达成',boundaries:'与计划生成不同，本路线聚焦结果核验',aliases:['Isolated outcome verification'],related_route_ids:[route.id],active:true}};
 const newly=await deliverPaper(rawCall,newInput);assert.ok(newly.route_id!==route.id);assert.equal(newly.delivery.status,'STRUCTURALLY_COMPLETE');
 const listed=await allRoutes(rawCall,'test'),newRoute=listed.find(r=>r.id===newly.route_id);assert.ok(newRoute.data.representative_paper_ids.includes(pid));assert.equal(newRoute.representative_papers[0].contribution,card.data.contribution);
 await assert.rejects(()=>rawCall('save_paper_route',{collection:'test',data:{...newInput.new_route,title:'isolated OUTCOME verification'},expected_revision:0,request_id:'delivery-duplicate-route',reason:'同义查重测试'}),e=>e.code==='ROUTE_DUPLICATE');
 for(let i=0;i<14;i++)await rawCall('save_paper_route',{collection:'test',data:{title:'隔离扩展路线 '+i},expected_revision:0,request_id:'delivery-many-route-'+i,reason:'完整分页测试'});
 const paged=new Set();let offset=0;do{const r=await rawCall('list_paper_routes',{collection:'test',limit:3,offset});for(const x of r.routes)paged.add(x.id);offset=r.next_offset}while(offset!==null);assert.equal(paged.size,16);
 const routeCards=await rawCall('list_paper_cards',{collection:'test',route_id:newly.route_id});assert.equal(routeCards.total,1);
 const allCards=await rawCall('list_paper_cards',{collection:'test'});assert.equal(allCards.cards.filter(c=>c.paper_id===pid).length,1);
 // Schema-level completeness rejects placeholders but accepts specific documented unknowns.
 let current=(await rawCall('read_paper_card',{paper_id:pid})).card;
 const update={paper_id:pid,expected_revision:current.revision,expected_paper_revision:current.metadata_revision,request_id:'delivery-placeholder',reason:'占位校验',data:{...current.data,question:'**待补充。**'}};
 await assert.rejects(()=>rawCall('save_paper_card',update),e=>e.code==='CARD_INCOMPLETE');
 await assert.rejects(()=>rawCall('save_paper_card',{...update,request_id:'delivery-floating-version',data:{...current.data,source_pdf_id:null,paper_version:'最新版'}}),e=>e.code==='CARD_INCOMPLETE');
 await rawCall('save_paper_card',{...update,request_id:'delivery-specific-unknown',data:{...current.data,model_settings:'原文附录未披露推理预算，待核作者配置文件；不按参数量推断能力'}});
 current=(await rawCall('read_paper_card',{paper_id:pid})).card;
 const update2={...update,expected_revision:current.revision,request_id:'delivery-live-contribution',data:{...current.data,contribution:'隔离测试：最新一句话贡献，中文回读'}};
 await rawCall('save_paper_card',update2);
 const reps=(await allRoutes(rawCall,'test')).find(r=>r.id===newly.route_id).representative_papers;assert.equal(reps[0].contribution,update2.data.contribution);
 await rawCall('save_paper_library_overview',{collection:'test',expected_revision:0,request_id:'delivery-overview',reason:'隔离总览',data:{scope:'隔离研究范围',representative_paper_ids:[pid]}});
 const overview=await rawCall('get_paper_library_overview',{collection:'test'});assert.equal(overview.representative_papers[0].contribution,update2.data.contribution);assert.ok(overview.counts.empty_cards>=1);
 // Fault injection rolls back data+history; immutable recovery draft survives.
 current=(await rawCall('read_paper_card',{paper_id:pid})).card;
 const failing={...update2,expected_revision:current.revision,request_id:'delivery-save-failure',data:{...current.data,contribution:'隔离故障后应恢复的拟稿'}};
 const draftArgs={paper_id:pid,draft_key:'fault-card',expected_revision:0,request_id:'delivery-keep-failure',reason:'故障恢复点',data:{step:'card',tool:'save_paper_card',arguments:failing}};
 await rawCall('save_paper_delivery_draft',draftArgs);assert.equal((await rawCall('save_paper_delivery_draft',draftArgs)).idempotent,true);
 await db.exec("CREATE TRIGGER delivery_reject_card BEFORE INSERT ON paper_cards BEGIN SELECT RAISE(ABORT, 'isolated save failure'); END");
 await assert.rejects(()=>rawCall('save_paper_card',failing),/isolated save failure/);
 const failedResponse=await handleMcp(new Request('https://forum.test/mcp',{method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-id':'archive-fixture'},body:JSON.stringify({jsonrpc:'2.0',id:8,method:'tools/call',params:{name:'save_paper_card',arguments:failing}})}),env);const failure=(await failedResponse.json()).result;assert.equal(failure.isError,true);assert.equal(failure.structuredContent.error.code,'INTERNAL_ERROR');assert.ok(failure.structuredContent.error.incident);assert.ok(!JSON.stringify(failure).includes('isolated save failure'));

 assert.equal((await rawCall('read_paper_card',{paper_id:pid})).card.revision,current.revision);
 assert.deepEqual((await rawCall('read_paper_delivery_draft',{paper_id:pid,draft_key:'fault-card'})).data.arguments,failing);
 await db.exec('DROP TRIGGER delivery_reject_card');await rawCall('save_paper_card',failing);assert.equal((await rawCall('save_paper_card',failing)).idempotent,true);
 // Two actual concurrent CAS writes: one commits, the other reports conflict.
 current=(await rawCall('read_paper_card',{paper_id:pid})).card;
 const concurrent=await Promise.allSettled(['A','B'].map(n=>runTool(env,human,'save_paper_card',{...failing,expected_revision:current.revision,request_id:'delivery-concurrent-'+n,data:{...current.data,question:'隔离并发窗口 '+n}})));
 assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);assert.equal(concurrent.find(r=>r.status==='rejected').reason.code,'REVISION_CONFLICT');
 const foreign={...human,id:'foreign-principal',role:'AGENT',method:'agent-key',permissions:['read'],name:'Unknown'};
 await assert.rejects(()=>runTool(env,foreign,'read_paper_delivery_draft',{paper_id:pid,draft_key:'fault-card'}),e=>e.code==='EDIT_SCOPE_DENIED');
 await assert.rejects(()=>rawCall('save_paper_delivery_notes',{paper_id:pid,data:{expected_reply_id:otherReply.reply_id},expected_revision:2,request_id:'delivery-wrong-reply',reason:'越权测试'}),e=>e.code==='REPLY_TOPIC_MISMATCH');
 // A candidate without a PDF remains a candidate, despite complete card prose.
 let otherCard=(await rawCall('read_paper_card',{paper_id:other.paper_id})).card;
 await rawCall('save_paper_card',{paper_id:other.paper_id,expected_revision:0,expected_paper_revision:otherCard.metadata_revision,request_id:'delivery-candidate-card',reason:'状态独立测试',data:{...card.data,source_pdf_id:null,entry_state:'CANDIDATE'}});
 await rawCall('save_paper_delivery_notes',{paper_id:other.paper_id,expected_revision:0,request_id:'delivery-unavailable-pdf',reason:'如实说明来源限制',data:{source_status:'UNAVAILABLE',source_reason:'隔离测试原文许可未取得，未上传 PDF',alternative_sources:['隔离作者摘要 fixture://abstract']}});
 check=await rawCall('check_paper_delivery',{paper_id:other.paper_id});assert.equal(check.independent_states.reading,'TO_READ');assert.equal(check.independent_states.scientific_review,'NOT_REVIEWED');assert.ok(check.missing.includes('source'));assert.equal(check.independent_states.source,'EXPLAINED_UNAVAILABLE');
 otherCard=(await rawCall('read_paper_card',{paper_id:other.paper_id})).card;assert.equal(otherCard.entry_state,'CANDIDATE');
 await rawCall('save_paper_card',{paper_id:other.paper_id,expected_revision:otherCard.revision,expected_paper_revision:otherCard.metadata_revision,request_id:'delivery-internal-card',reason:'内部报告独立统计',data:{...otherCard.data,record_kind:'INTERNAL_REPORT'}});
 const counts=(await rawCall('get_paper_library_overview',{collection:'test'})).counts;assert.equal(counts.internal_reports,1);assert.equal(counts.external_papers,1);
 // Disabling a route does not delete its ID/history and cannot satisfy active membership.
 const inactive=(await allRoutes(rawCall,'test')).find(r=>r.id===newly.route_id);
 await rawCall('save_paper_route',{collection:'test',route_id:inactive.id,expected_revision:inactive.revision,request_id:'delivery-inactive-route',reason:'停用测试',data:{...inactive.data,active:false}});
 current=(await rawCall('read_paper_card',{paper_id:pid})).card;
 await assert.rejects(()=>rawCall('save_paper_card',{...failing,expected_revision:current.revision,request_id:'delivery-use-inactive',data:current.data}),e=>e.code==='INACTIVE_ROUTE');
 // PDF bytes, original main chapters, source association, history and tool compatibility retained.
 assert.equal(createHash('sha256').update(Buffer.from(await (await bucket.get('archive-pdf')).arrayBuffer())).digest('hex'),sha);
 assert.equal((await rawCall('get_attachment_info',{attachment_id:fid})).attachment.reply_id,reply.reply_id);
 assert.equal((await rawCall('read_paper_report',{paper_id:pid,sections:['overview']})).sections.overview,data.sections.overview);
 assert.equal((await rawCall('get_paper_library_guide',{section:'all'})).delivery_guide.examples.length,2);
 const originalEvidence=(await db.prepare('SELECT evidence FROM paper_readings WHERE id=?').bind(pid).first()).evidence;
 await db.prepare('UPDATE paper_readings SET evidence=? WHERE id=?').bind(JSON.stringify(Array.from({length:109},(_,i)=>({id:'isolated'+i,file_id:'file_missing'+i,verification:'UNVERIFIED'}))),pid).run();const manyFiles=await rawCall('check_paper_delivery',{paper_id:pid});assert.ok(manyFiles.checks.find(c=>c.key==='attachment').files.length>100);assert.ok(manyFiles.missing.includes('attachment'));await db.prepare('UPDATE paper_readings SET evidence=? WHERE id=?').bind(originalEvidence,pid).run();

 // v70.1: evidence labels are submitted source annotations, not a platform verification verdict.
 const evidenceFixture=[...Array.from({length:29},(_,i)=>({id:'source'+i,verification:'VERIFIED_SOURCE'})),{id:'author',verification:'AUTHOR_REPORTED'},{id:'interpretation',verification:'INTERPRETATION'},{id:'unverified',verification:'UNVERIFIED'},{id:'legacy',verification:'VERIFIED'},{id:'missing'}];
 const evidenceJson=JSON.stringify(evidenceFixture);
 await db.prepare('UPDATE paper_readings SET evidence=? WHERE id=?').bind(evidenceJson,pid).run();
 const evidenceCheck=(await rawCall('check_paper_delivery',{paper_id:pid})).checks.find(c=>c.key==='evidence');
 assert.deepEqual(evidenceCheck.verification_counts,{VERIFIED_SOURCE:29,AUTHOR_REPORTED:1,INTERPRETATION:1,UNVERIFIED:1,UNKNOWN:2});
 assert.equal(evidenceCheck.total,34);assert.equal(evidenceCheck.unverified,1);assert.equal(Object.values(evidenceCheck.verification_counts).reduce((a,b)=>a+b,0),34);
 assert.equal(evidenceCheck.platform_verification.status,'NOT_ASSESSED_BY_THIS_CHECK');
 assert.equal((await db.prepare('SELECT evidence FROM paper_readings WHERE id=?').bind(pid).first()).evidence,evidenceJson);
 await db.prepare('UPDATE paper_readings SET evidence=? WHERE id=?').bind(originalEvidence,pid).run();
 // Same observed Example B pointer syntax, isolated fixture only. Saving a pointer remains allowed as a draft.
 const pointer='示例文献完整九章请参见共享reading revision1。';
 const pointerDoc=await rawCall('save_paper_document',{paper_id:pid,kind:'READING',title:'【系统测试】仅指向其他位置',source_pdf_id:fid,expected_revision:0,reason:'隔离指向占位复现',request_id:'delivery-pointer-doc',data:{sections:{overview:pointer}}});
 const pointerCheck=(await rawCall('read_paper_card',{paper_id:pid})).card.delivery_check.checks.find(c=>c.key==='document').documents.find(d=>d.id===pointerDoc.document_id);
 assert.equal(pointerCheck.chapters.find(c=>c.key==='overview').state,'REFERENCE_ONLY');assert.equal(pointerCheck.missing_sections.length,9);
 assert.equal((await rawCall('read_paper_document',{paper_id:pid,document_id:pointerDoc.document_id,section:'overview'})).data.body,pointer);
 const originalSections=(await db.prepare('SELECT sections FROM paper_readings WHERE id=?').bind(pid).first()).sections;
 await db.prepare('UPDATE paper_readings SET sections=? WHERE id=?').bind(JSON.stringify({...JSON.parse(originalSections),overview:'正文见别处。'}),pid).run();
 const mainCheck=(await rawCall('read_paper',{paper_id:pid})).delivery.checks.find(c=>c.key==='reading');assert.equal(mainCheck.complete,false);assert.equal(mainCheck.chapters[0].state,'REFERENCE_ONLY');
 await db.prepare('UPDATE paper_readings SET sections=? WHERE id=?').bind(originalSections,pid).run();
 console.log('PASS v70.1: original evidence distribution/unknowns and platform scope; read-only preservation; reference-only chapters in main/independent reading; existing MCP readback contracts.');
 const {researchBackup,topicExport}=await import(out+'/exports.mjs');
 const exported=await topicExport(env,foreign,topic);assert.ok(!exported.content_revisions.some(r=>r.object_type==='paper_delivery_draft'));
 const backup=await researchBackup(env,human),tables=JSON.parse(backup.payload_json);assert.ok(tables.paper_delivery_records.length>0);assert.ok(tables.paper_route_names.length>0);
 const backupDir=out+'/delivery-backup';fs.mkdirSync(backupDir+'/files',{recursive:true});fs.writeFileSync(backupDir+'/research.json',JSON.stringify(backup));for(const f of backup.files){const row=await db.prepare('SELECT object_key FROM attachments WHERE id=?').bind(f.id).first();fs.writeFileSync(backupDir+'/'+f.archive_path,Buffer.from(await (await bucket.get(row.object_key)).arrayBuffer()))}
 const restored=JSON.parse(execFileSync('python3',['clients/restore_backup.py',backupDir,'--destination',out+'/delivery-restored','--migrations','drizzle'],{encoding:'utf8'}));assert.equal(restored.counts.paper_delivery_records,tables.paper_delivery_records.length);assert.equal(restored.counts.paper_route_names,tables.paper_route_names.length);assert.equal(restored.files_verified,backup.files.length);
 console.log('PASS draft privacy in topic export; safe MCP incident; nonempty delivery records and route alias keys restored with all PDF hashes.');
 console.log('PASS 9 delivery acceptance groups: complete reading/missing card and owner; latest card/overview/representative; existing+new route executable flows; 16 routes paginated and alias dedup; injected failure/draft/resume; concurrent CAS; idempotent objects; candidates/internal/source exceptions independent; original bytes/history/security preserved.');
}finally{await mf.dispose()}
