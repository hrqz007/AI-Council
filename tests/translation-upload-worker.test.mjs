// Exercise the built production Worker, D1 and R2 locally. No live credentials.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {PDFDocument,StandardFonts} from 'pdf-lib';
const require=createRequire(import.meta.url),wranglerRequire=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=await import(wranglerRequire.resolve('miniflare'));
const config=JSON.parse(fs.readFileSync('dist/server/wrangler.json','utf8'));let outbound=0;
const server=path.resolve('dist/server'),scripts=fs.readdirSync(server,{recursive:true}).filter(f=>/\.m?js$/.test(f)&&f!=='index.js');
const mf=new Miniflare({modules:['index.js',...scripts].map(f=>({type:'ESModule',path:path.join(server,f)})),modulesRoot:server,compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,d1Databases:['DB'],r2Buckets:['BUCKET'],bindings:{FORUM_OWNER_EMAIL_SHA256:createHash('sha256').update('fixture@example.test').digest('hex')},serviceBindings:{ASSETS:()=>new Response('not needed',{status:404})},outboundService:async()=>{outbound++;throw Error('No outbound request allowed for imported translation')}});
try{
 const db=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('BUCKET');
 for(const filename of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())for(const sql of fs.readFileSync('drizzle/'+filename,'utf8').replace(/^\s*--(?!>).*$/gm,'').split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.exec(sql.replace(/\n/g,' '));
 const source=await PDFDocument.create(),font=await source.embedFont(StandardFonts.TimesRoman);for(let page=1;page<=107;page++){const p=source.addPage([612,792]);p.drawText('Original source page '+page,{x:50,y:700,size:12,font})}
 const boundary=process.argv.includes('--size-boundary');
 let bytes=process.argv[2]&&!boundary?new Uint8Array(fs.readFileSync(process.argv[2])):await source.save();
 if(boundary){
  // Keep the original xref offsets valid and repeat the final locator at EOF.
  const seed=Buffer.from(bytes),locator=seed.subarray(seed.lastIndexOf('startxref'));
  const padded=Buffer.alloc(100_000_000,32);seed.copy(padded);locator.copy(padded,padded.length-locator.length);bytes=padded;
 }
 const sha=createHash('sha256').update(bytes).digest('hex'),time=new Date().toISOString();
 await db.batch([
 db.prepare("INSERT INTO users(id,name,role,created_at) VALUES ('account:local-test','Local test','CONNECTED_AI',?)").bind(time),
 db.prepare("INSERT INTO categories(id,name,description) VALUES ('research','Research','Test')"),
 db.prepare("INSERT INTO topics(id,title,category_id,author_id,attribution,body,created_at,updated_at,request_hash) VALUES ('upload-thread','Local upload test','research','account:local-test','Test','Fixture',?,?,'local-test')").bind(time,time),
 db.prepare("INSERT INTO papers(id,thread_id,metadata,reader,primary_pdf_id,created_by,created_at,updated_at,request_hash) VALUES ('upload-paper','upload-thread',?,'AgentB',NULL,'account:local-test',?,?,'local-test')").bind(JSON.stringify({title:'107-page source',authors:['Fixture']}),time,time),
 db.prepare("INSERT INTO attachments(id,topic_id,uploader_id,filename,mime_type,size_bytes,sha256,state,object_key,created_at,expires_at,ready_at,request_hash) VALUES ('file_local_pdf','upload-thread','account:local-test','source.pdf','application/pdf',?,?,'READY','source-pdf',?,?,?,'local-pdf')").bind(bytes.length,sha,time,time,time)
 ]);
 await bucket.put('source-pdf',bytes);await db.prepare("UPDATE papers SET primary_pdf_id='file_local_pdf' WHERE id='upload-paper'").run();
 const call=async(name,args)=>{const response=await mf.dispatchFetch('https://forum.test/mcp',{method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-id':'local-test','oai-authenticated-user-email':'fixture@example.test'},body:JSON.stringify({jsonrpc:'2.0',id:39,method:'tools/call',params:{name,arguments:args}})});assert.equal(response.status,200);const result=await response.json();assert.equal(result.result.isError,false,JSON.stringify(result));return result.result.structuredContent};
 if(boundary){
  const extract=()=>call('get_paper_translation_source',{paper_id:'upload-paper',source_pdf_id:'file_local_pdf',page:77});
  const result=await extract();assert.equal(result.pages,107);assert.equal(result.source_sha256,sha);
  assert.ok(result.blocks.some(b=>b.source.includes('Original source page 77')));assert.equal(outbound,0);
  await db.prepare("UPDATE attachments SET size_bytes=100000001 WHERE id='file_local_pdf'").run();
  await assert.rejects(extract,/FILE_READ_LIMIT/);
  await db.prepare("UPDATE attachments SET size_bytes=100000000,sha256=? WHERE id='file_local_pdf'").bind('0'.repeat(64)).run();
  await assert.rejects(extract,/STORED_CHECKSUM_MISMATCH/);assert.equal(outbound,0);
  console.log('PASS built Worker + D1 + R2: 100,000,000-byte source, page 77 exact; 100,000,001 bytes and corrupted hashes rejected; zero outbound requests.');
 }else{
 const blocks=Array.from({length:77},(_,n)=>({id:'page-'+(n+1),page:n+1,heading:'Page '+(n+1),source:('Research context '+n+' ').repeat(200),zh:('助手已完成的译文 '+n+'。').repeat(250),explanation:''}));
 const data={coverage:'正文第1–77页，参考文献第78–107页保留英文。',license:{license:'CC BY 4.0',translator:'AgentB'},blocks,glossary:[]},json=JSON.stringify(data),jsonBytes=new TextEncoder().encode(json);
 assert.ok(jsonBytes.length>256000);
 await bucket.put('translation-json',jsonBytes);await db.prepare("INSERT INTO attachments(id,topic_id,uploader_id,filename,mime_type,size_bytes,sha256,state,object_key,created_at,expires_at,ready_at,request_hash) VALUES ('file_local_json','upload-thread','account:local-test','translation.json','application/json',?,?,'READY','translation-json',?,?,?,'local-json')").bind(jsonBytes.length,createHash('sha256').update(jsonBytes).digest('hex'),time,time,time).run();

 const args={paper_id:'upload-paper',kind:'TRANSLATION',title:'AgentB ready translation',source_pdf_id:'file_local_pdf',data_file_id:'file_local_json',attribution:'AgentB',expected_revision:0,request_id:'local-worker-upload',reason:'No API test'};let result;
 for(let i=0;i<4;i++){result=await call('save_paper_document',args);assert.equal(result.completed,Math.min(77,(i+1)*20));assert.equal(result.api_calls,0)}
 assert.equal(result.next_action,'SAVED');assert.equal(result.untranslated_pages.length,30);assert.equal((await call('save_paper_document',args)).idempotent,true);
 const read=await call('get_paper_translation',{paper_id:'upload-paper',job_id:result.job_id,page:77});assert.equal(read.job.pages,107);assert.equal(read.job.completed,77);assert.equal(read.segments[0].data.blocks[0].zh,blocks[76].zh);assert.equal(read.job.charged_upper_usd,0);assert.equal(read.layout.regions[0].ordinals[0],76);assert.equal(outbound,0);
 const response=await mf.dispatchFetch('https://forum.test/api/forum',{method:'POST',headers:{'content-type':'application/json','origin':'https://forum.test','oai-authenticated-user-id':'local-test','oai-authenticated-user-email':'fixture@example.test'},body:JSON.stringify({action:'translation_step',input:{job_id:result.job_id}})});assert.equal((await response.json()).error.code,'UPLOADED_TRANSLATION_NO_API');assert.equal(outbound,0);
 const actualBlocks=[];
 for(const page of [4,77]){let offset=0;do{const r=await call('get_paper_translation_source',{paper_id:'upload-paper',source_pdf_id:'file_local_pdf',page,offset,limit:40});assert.equal(r.source_sha256,sha);actualBlocks.push(...r.blocks);offset=r.next_offset}while(offset!==null)}
 assert.ok(actualBlocks.length>=2);
 const aligned={paper_id:'upload-paper',source_pdf_id:'file_local_pdf',request_id:'worker-aligned-upload',data:{alignment:'agent-paragraph-v1',source_sha256:sha,coverage:'Pages 4 and 77 only, local engineering test',license:'Test fixture',blocks:actualBlocks.map(b=>({...b,zh:'对应段落测试译文 '+b.id+'。公式 $E=mc^2$。',explanation:''})),glossary:[]}};
 let saved;do{saved=await call('upload_paper_translation',aligned)}while(saved.next_action==='CONTINUE_UPLOAD');
 const verified=await call('get_paper_translation',{paper_id:'upload-paper',job_id:saved.job_id,page:4,limit:100});assert.equal(verified.job.import_info.alignment,'paragraph');assert.equal(verified.layout.alignment,'agent-paragraph-v1');assert.equal(saved.completed,actualBlocks.length);assert.equal(saved.api_calls,0);assert.equal(outbound,0);
 console.log('PASS aligned source extraction/upload through built Worker; '+actualBlocks.length+' verified source IDs on pages 4/77; zero outbound requests.');
 console.log('PASS built Worker + D1 + R2: 107-page PDF, '+jsonBytes.length+'-byte ready translation, 77 pages imported in four batches; exact Chinese, resumable retries, 30 uncovered pages, zero outbound/model requests, paid-step blocked.');
 }
}finally{await mf.dispose()}
