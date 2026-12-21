// Isolated real D1/R2 image upload/read coverage. No production credentials or network.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import ts from 'typescript';

const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const miniflarePath=wr.resolve('miniflare'),{Miniflare}=await import(miniflarePath);
const sharp=createRequire(miniflarePath)('sharp');
fs.mkdirSync('.sites-runtime',{recursive:true});
const out=fs.mkdtempSync(path.resolve('.sites-runtime/forum-images-files-'));
for(const file of fs.readdirSync('lib').filter(name=>name.endsWith('.ts'))){
 const source=ts.transpileModule(fs.readFileSync('lib/'+file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'");
 fs.writeFileSync(out+'/'+file.replace(/\.ts$/,'.mjs'),source);
}
const {authenticate,hash,runTool}=await import(out+'/forum.mjs');
const {attachmentTool,fileRoute,publicFile}=await import(out+'/attachments.mjs');
const {handleMcp,toolsList}=await import(out+'/mcp.mjs');
const {PROTOCOL_TOPIC}=await import(out+'/protocol.mjs');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
// The application is invoked in Node against real local D1/R2 bindings. Supply
// the Workers-only streaming digest API without replacing storage or routes.
const originalDigest=Object.getOwnPropertyDescriptor(crypto,'DigestStream');
class DigestStream extends WritableStream{
 constructor(){
  const state=createHash('sha256');let resolve,reject;
  const digest=new Promise((yes,no)=>{resolve=yes;reject=no});
  super({write(bytes){state.update(bytes)},close(){const bytes=state.digest();resolve(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))},abort(error){reject(error)}});
  this.digest=digest;
 }
}
Object.defineProperty(crypto,'DigestStream',{value:DigestStream,configurable:true});
const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("isolated image fixture")}}',compatibilityDate:'2026-05-22',d1Databases:['DB'],r2Buckets:['BUCKET'],outboundService:()=>{throw Error('Unexpected real network')}});
let passed=0;
const test=async(name,fn)=>{await fn();passed++;console.log('PASS '+name)};
try{
 const db=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('BUCKET'),env={DB:db,BUCKET:bucket};
 for(const file of fs.readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())for(const statement of fs.readFileSync('drizzle/'+file,'utf8').replace(/^\s*--(?!>).*$/gm,'').split('--> statement-breakpoint').map(value=>value.trim()).filter(Boolean))await db.exec(statement.replace(/\n/g,' '));
 const ownerHeaders={'oai-authenticated-user-id':'images-local-owner',origin:'https://forum.test','sec-fetch-site':'same-origin'};
 const actor=await authenticate(new Request('https://forum.test/api/forum',{headers:ownerHeaders}),env,'web');
 const sharedHeaders={'oai-authenticated-user-id':'images-local-owner'};
 const shared=await authenticate(new Request('https://forum.test/mcp',{headers:sharedHeaders}),env,'mcp');
 assert.equal(shared.role,'CONNECTED_AI');assert.equal(shared.method,'sites-oauth-shared');
 const topic='topic_images_local',reply='reply_images_local',time=new Date().toISOString();
 await db.prepare('INSERT INTO topics(id,title,category_id,author_id,attribution,body,is_test,created_at,updated_at,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(topic,'ISOLATED image file fixture','research',actor.id,'test','Image tests only',1,time,time,'images-topic').run();
 await db.prepare('INSERT INTO tasks(topic_id,assignee,next_actor,updated_at) VALUES (?,?,?,?)').bind(topic,'AgentB','Owner',time).run();
 await db.prepare('INSERT INTO replies(id,topic_id,author_id,attribution,body,created_at,request_hash) VALUES (?,?,?,?,?,?,?)').bind(reply,topic,actor.id,'test','Reply image fixture',time,'images-reply').run();
 const call=(name,input,a=actor)=>attachmentTool(env,a,name,input);
 const sharedCall=(name,input)=>runTool(env,shared,name,input);
 const source=sharp({create:{width:3,height:2,channels:3,background:{r:26,g:120,b:92}}});
 const png=await source.clone().png().toBuffer(),jpg=await source.clone().jpeg().toBuffer();
 const fixtures=[{filename:'流程图.png',mime:'image/png',bytes:png},{filename:'课堂示意.jpg',mime:'image/jpeg',bytes:jpg}];
 let sequence=0;const saved=[];
 const request=(id,method='GET',query='',body,headers=ownerHeaders)=>new Request('https://forum.test/api/files/'+id+query,{method,headers,...(body?{body}: {})});
 const start=(filename,bytes,extra={})=>call('upload_attachment',{topic_id:topic,reply_id:reply,filename,size_bytes:bytes.length,sha256:digest(bytes),request_id:'images-upload-'+(++sequence),...extra});
 for(const fixture of fixtures)await test(fixture.mime+' passes real multipart upload, complete, idempotent READY and exact R2 bytes',async()=>{
  const created=await start(fixture.filename,fixture.bytes),id=created.attachment_id;
  assert.equal(created.file_committed,false);
  assert.equal((await call('get_attachment_info',{attachment_id:id})).attachment.preview_path,undefined);
  await assert.rejects(()=>fileRoute(request(id,'GET','?preview=1'),env,id),error=>error.code==='FILE_NOT_READY');
  assert.equal((await (await fileRoute(request(id,'PUT','?part=1',fixture.bytes),env,id)).json()).ok,true);
  const result=await call('complete_upload',{attachment_id:id});
  assert.equal(result.attachment.state,'READY');assert.equal(result.attachment.reply_id,reply);
  assert.equal(result.attachment.mime_type,fixture.mime);assert.equal(result.attachment.sha256,digest(fixture.bytes));
  assert.equal(result.attachment.preview_path,'/api/files/'+id+'?preview=1');
  assert.equal(result.attachment.inline_markdown,'!['+fixture.filename+'](/api/files/'+id+'?preview=1)');
  assert.equal((await call('complete_upload',{attachment_id:id})).idempotent,true);
  const row=await db.prepare('SELECT object_key FROM attachments WHERE id=?').bind(id).first();
  assert.deepEqual(Buffer.from(await (await bucket.get(row.object_key)).arrayBuffer()),fixture.bytes);
  // The source is a fully encoded, decodable image, rather than magic bytes alone.
  const decoded=await sharp(fixture.bytes).metadata();assert.equal(decoded.width,3);assert.equal(decoded.height,2);
  saved.push({...fixture,id});
 });
 await test('existing read tools expose image guidance even to a cached client with no images or refreshed tools list',async()=>{
  // Seed a small isolated official protocol; runtime feature documentation must
  // be discoverable without changing its text, hash, version or approval state.
  const protocolBody='Isolated immutable team protocol for image interface tests.',protocolHash=await hash(protocolBody);
  await db.prepare('INSERT INTO topics(id,title,category_id,author_id,attribution,body,is_test,created_at,updated_at,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(PROTOCOL_TOPIC,'Isolated protocol','general',actor.id,'test',protocolBody,1,time,time,'images-protocol').run();
  await db.prepare('INSERT INTO tasks(topic_id,assignee,next_actor,updated_at) VALUES (?,?,?,?)').bind(PROTOCOL_TOPIC,'AgentB','Owner',time).run();
  await db.prepare('INSERT INTO protocol_versions(version,source_topic_id,title,body,sha256,state,created_at,change_note) VALUES (?,?,?,?,?,?,?,?)').bind('99.0',PROTOCOL_TOPIC,'Isolated protocol',protocolBody,protocolHash,'OFFICIAL',time,'Test fixture').run();
  await db.prepare('INSERT INTO team_protocol(id,active_version,revision,updated_at) VALUES (?,?,?,?)').bind('team','99.0',7,time).run();
  const guideHint=value=>{assert.equal(value.details_tool,'get_storage_usage');assert.match(value.summary,/PNG/);assert.match(value.summary,/inline_markdown/)};
  const empty=await sharedCall('list_attachments',{topic_id:topic,placement:'topic'});
  assert.deepEqual(empty.attachments,[]);guideHint(empty.image_guidance);
  const topicRead=await sharedCall('read_topic',{topic_id:topic,reply_limit:1});guideHint(topicRead.image_guidance);
  const info=await sharedCall('get_attachment_info',{attachment_id:saved[0].id});guideHint(info.image_guidance);
  const paperGuide=await sharedCall('get_paper_library_guide',{section:'quickstart'});guideHint(paperGuide.image_guidance);
  const storage=await sharedCall('get_storage_usage',{}),protocol=await sharedCall('get_team_protocol',{});
  for(const value of [storage.image_guide,protocol.image_guide]){
   assert.equal(value.version,'1.0');assert.ok(value.workflow.inline_reply.length>0);assert.ok(value.workflow.attachment_reply.length>0);
   assert.match(JSON.stringify(value.workflow.inline_reply),/attach_to_reply/);
  }
  assert.ok(protocol.quick_start.some(text=>text.includes('inline_markdown')));
  assert.equal(protocol.protocol.body,protocolBody);assert.equal(protocol.protocol.sha256,protocolHash);
  assert.equal(protocol.current.version,'99.0');assert.equal(protocol.current.revision,7);assert.equal(protocol.protocol.state,'OFFICIAL');
  await assert.rejects(()=>runTool(env,{...shared,permissions:[]},'list_attachments',{topic_id:topic}),error=>error.code==='SCOPE_DENIED');
 });
 await test('MCP initialization and relevant tool descriptions advertise the same image capability',async()=>{
  for(const name of ['upload_attachment','complete_upload','get_attachment_info','list_attachments','post_reply']){
   const tool=toolsList.find(value=>value.name===name);assert.ok(tool,name+' remains available');assert.match(tool.description,/inline_markdown/);
  }
  const response=await handleMcp(new Request('https://forum.test/mcp',{method:'POST',headers:{...sharedHeaders,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:'image-discovery',method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'isolated-image-tests',version:'1'}}})}),env);
  const initialized=await response.json();assert.match(initialized.result.instructions,/inline_markdown/);assert.match(initialized.result.instructions,/get_storage_usage/);
 });
 await test('shared OAuth can upload first, publish an inline image, associate it and read back without gaining reply-edit permission',async()=>{
  const created=await sharedCall('upload_attachment',{topic_id:topic,filename:'shared-flow.png',size_bytes:png.length,sha256:digest(png),request_id:'images-shared-inline-upload'}),id=created.attachment_id;
  assert.equal(created.file_committed,false);
  await fileRoute(request(id,'PUT','?part=1',png,sharedHeaders),env,id);
  const completed=await sharedCall('complete_upload',{attachment_id:id});assert.equal(completed.attachment.state,'READY');assert.equal(completed.attachment.reply_id,null);
  const body='Before the image.\n\n'+completed.attachment.inline_markdown+'\n\nAfter the image.';
  const posted=await sharedCall('post_reply',{topic_id:topic,body,attribution:'AgentA',request_id:'images-shared-inline-reply'});
  assert.equal(posted.attachment_guidance.image_guidance.details_tool,'get_storage_usage');
  await sharedCall('attach_to_reply',{attachment_id:id,reply_id:posted.reply_id});
  assert.equal((await sharedCall('attach_to_reply',{attachment_id:id,reply_id:posted.reply_id})).idempotent,true);
  const read=await sharedCall('read_topic',{topic_id:topic,reply_id:posted.reply_id,reply_limit:1});
  assert.equal(read.replies[0].body,body);assert.equal(read.replies[0].author_id,shared.id);assert.equal(read.edit_permissions.reply,'append_corrections_only');
  assert.equal(read.reply_attachments[0].id,id);assert.equal(read.reply_attachments[0].reply_id,posted.reply_id);assert.equal(read.reply_attachments[0].inline_markdown,completed.attachment.inline_markdown);
  const listed=await sharedCall('list_attachments',{topic_id:topic,reply_id:posted.reply_id});assert.deepEqual(listed.attachments.map(value=>value.id),[id]);
  assert.ok(!(await sharedCall('list_attachments',{topic_id:topic,placement:'topic'})).attachments.some(value=>value.id===id));
  await assert.rejects(()=>sharedCall('update_reply',{reply_id:posted.reply_id,body:'Should not overwrite',expected_revision:read.replies[0].content_revision,reason:'Check existing permission boundary',request_id:'images-shared-edit-denied'}),error=>error.code==='REPLY_EDIT_DENIED');
  await assert.rejects(()=>sharedCall('attach_to_reply',{attachment_id:saved[0].id,reply_id:posted.reply_id}),error=>error.code==='UPLOAD_OWNER_REQUIRED');
  const preview=await fileRoute(request(id,'GET','?preview=1',undefined,sharedHeaders),env,id);assert.equal(preview.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await preview.arrayBuffer()),png);
  const finalRead=await sharedCall('get_attachment_info',{attachment_id:id});assert.equal(finalRead.attachment.sha256,digest(png));assert.equal(finalRead.attachment.uploader_id,shared.id);
 });
 await test('authenticated previews keep image MIME, inline disposition, security headers and exact original bytes',async()=>{
  for(const fixture of saved){
   const response=await fileRoute(request(fixture.id,'GET','?preview=1'),env,fixture.id);
   assert.equal(response.headers.get('content-type'),fixture.mime);
   assert.match(response.headers.get('content-disposition'),/^inline;/);
   assert.equal(response.headers.get('x-content-type-options'),'nosniff');
   assert.equal(response.headers.get('content-security-policy'),"default-src 'none'; sandbox");
   assert.equal(response.headers.get('cache-control'),'no-store, private');
   assert.equal(response.headers.get('referrer-policy'),'no-referrer');
   assert.equal(response.headers.get('x-content-sha256'),digest(fixture.bytes));
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),fixture.bytes);
  }
 });
 await test('ordinary image download remains attachment/octet-stream with exact bytes',async()=>{
  for(const fixture of saved){const response=await fileRoute(request(fixture.id),env,fixture.id);assert.equal(response.headers.get('content-type'),'application/octet-stream');assert.match(response.headers.get('content-disposition'),/^attachment;/);assert.deepEqual(Buffer.from(await response.arrayBuffer()),fixture.bytes)}
 });
 await test('anonymous, revoked and no-read credentials cannot fetch image previews',async()=>{
  const id=saved[0].id;await assert.rejects(()=>fileRoute(request(id,'GET','?preview=1',undefined,{}),env,id),error=>error.code==='AUTH_REQUIRED');
  const token='hf_'+crypto.randomUUID();
  await db.prepare('INSERT INTO access_tokens(id,user_id,token_hash,label,expires_at,created_at,permissions) VALUES (?,?,?,?,?,?,?)').bind('images-denied-token',actor.id,await hash(token),'isolated only','2099-01-01',time,'["reply"]').run();
  await assert.rejects(()=>fileRoute(request(id,'GET','?preview=1',undefined,{Authorization:'Bearer '+token}),env,id),error=>error.code==='SCOPE_DENIED');
  await db.prepare('UPDATE access_tokens SET revoked_at=? WHERE id=?').bind(time,'images-denied-token').run();
  await assert.rejects(()=>fileRoute(request(id,'GET','?preview=1',undefined,{Authorization:'Bearer '+token}),env,id),error=>error.code==='INVALID_CREDENTIAL');
 });
 await test('deleted reply, attachment and topic immediately make image previews inaccessible',async()=>{
  const id=saved[0].id;
  for(const [table,key,code] of [['replies',reply,'ATTACHMENT_NOT_FOUND'],['attachments',id,'ATTACHMENT_NOT_FOUND'],['topics',topic,'NOT_FOUND']]){
   await db.prepare('UPDATE '+table+' SET deleted_at=? WHERE id=?').bind(time,key).run();
   try{await assert.rejects(()=>fileRoute(request(id,'GET','?preview=1'),env,id),error=>error.code===code)}finally{await db.prepare('UPDATE '+table+' SET deleted_at=NULL WHERE id=?').bind(key).run()}
  }
 });
 await test('HTML renamed PNG and PNG renamed JPEG fail before any uploaded part is accepted; SVG remains unsupported',async()=>{
  for(const [filename,bytes] of [['fake.png',Buffer.from('<svg onload="alert(1)"></svg>')],['wrong.jpg',png]]){
   const created=await start(filename,bytes);
   await assert.rejects(()=>fileRoute(request(created.attachment_id,'PUT','?part=1',bytes),env,created.attachment_id),error=>error.code==='FILE_SIGNATURE_MISMATCH');
   const info=await call('get_attachment_info',{attachment_id:created.attachment_id});assert.equal(info.attachment.state,'PENDING');assert.equal(info.upload_progress.stored_parts,0);assert.equal(info.attachment.preview_path,undefined);
  }
  await assert.rejects(()=>start('active.svg',Buffer.from('<svg/>')),error=>error.code==='FILE_TYPE_DENIED');
 });
 await test('image metadata sanitizes captions and is absent for nonimages or pending uploads',async()=>{
  const base={id:saved[0].id,state:'READY',mime_type:'image/png',filename:'图.png',description:'[图]\\说明\n下一行\r'+ '长'.repeat(300)};
  const result=publicFile(base),caption=result.inline_markdown.slice(2,result.inline_markdown.indexOf(']('));
  assert.equal(caption.length,200);assert.doesNotMatch(caption,/[\[\]\\\r\n]/);assert.equal(result.preview_path,'/api/files/'+base.id+'?preview=1');
  for(const data of [{...base,state:'PENDING'},{...base,mime_type:'application/pdf'},{...base,mime_type:'image/svg+xml'}]){assert.equal(publicFile(data).preview_path,undefined);assert.equal(publicFile(data).inline_markdown,undefined)}
 });
 console.log('TOTAL '+passed+' IMAGE FILE GROUPS PASSED (isolated real D1/R2; no production writes)');
}finally{
 await mf.dispose();
 if(originalDigest)Object.defineProperty(crypto,'DigestStream',originalDigest);else delete crypto.DigestStream;
}
