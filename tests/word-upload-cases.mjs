// Runs only with the isolated D1/R2 bindings in writing-d1.test.mjs.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
class DigestStream extends WritableStream{
 constructor(){
  const h=createHash('sha256'),result=Promise.withResolvers();
  super({write(b){h.update(b)},close(){result.resolve(h.digest())},abort(e){result.reject(e)}});
  this.digest=result.promise;
 }
}
// A format probe fixture with a directory in part 2, not a complete document.
// Set WORD_FIXTURE_DIR for additional real LibreOffice Word/Excel samples.
function directoryFixture(name){
 const b=Buffer.alloc(5*1024*1024+512),i=b.length-128;
 b.write('d0cf11e0a1b11ae1','hex');b.writeUInt16LE(3,26);b.writeUInt16LE(0xfffe,28);b.writeUInt16LE(9,30);
 b.write(name,i,'utf16le');b.writeUInt16LE((name.length+1)*2,i+64);b[i+66]=2;
 return b;
}
export async function testWordUploads({asWeb,asAI,env,fileRoute,topic_id}){
 const previous=Object.getOwnPropertyDescriptor(crypto,'DigestStream');
 Object.defineProperty(crypto,'DigestStream',{value:DigestStream,configurable:true});
 const headers={origin:'https://forum.test','sec-fetch-site':'same-origin','oai-authenticated-user-id':'test-writing-owner'};
 const route=(id,query='',body)=>fileRoute(new Request('https://forum.test/api/files/'+id+query,{method:body?'PUT':'GET',headers,body}),env,id);
 async function send(filename,b){
  const {attachment_id:id,chunk_bytes:chunk}=await asWeb('upload_attachment',{topic_id,filename,size_bytes:b.length,sha256:digest(b),request_id:crypto.randomUUID()});
  for(let pos=0,part=1;pos<b.length;pos+=chunk,part++)assert.equal((await route(id,'?part='+part,b.subarray(pos,pos+chunk))).status,200);
  return (await asWeb('complete_upload',{attachment_id:id})).attachment;
 }
 try{
  const fixtures=process.env.WORD_FIXTURE_DIR,read=name=>readFileSync(join(fixtures,name));
  const cases=[['大文件.DOC',directoryFixture('WordDocument'),'application/msword']];
  if(fixtures)cases.push(['投稿初稿.doc',read('word.doc'),'application/msword'],['修订稿.docx',read('word.docx'),'application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
  const ids=[];
  for(const [name,b,mime] of cases){
   const f=await send(name,b);
   assert.equal(f.state,'READY');assert.equal(f.mime_type,mime);assert.equal(f.sha256,digest(b));
   const saved=await route(f.id,'?preview=1');
   assert.equal(saved.headers.get('content-type'),'application/octet-stream');
   assert(saved.headers.get('content-disposition').startsWith('attachment;'));
   assert(saved.headers.get('content-disposition').includes(encodeURIComponent(name)));
   assert.deepEqual(Buffer.from(await saved.arrayBuffer()),b);
   ids.push(f.id);
  }
  await asWeb('save_manuscript',{topic_id,expected_revision:1,kind:'version',request_id:crypto.randomUUID(),data:{label:'Word 文件',notes:'格式检查',attachment_ids:ids}});
  const result=await asAI('read_manuscript',{topic_id,section:'versions'});
  const files=result.entries[0].data.files;
  assert.deepEqual(files.map(f=>f.id).sort(),ids.sort());assert(files.every(f=>f.available));
  const mismatch=e=>e.code==='FILE_SIGNATURE_MISMATCH';
  await assert.rejects(()=>send('表格.doc',fixtures?read('test.xls'):directoryFixture('Workbook')),mismatch);
  await assert.rejects(()=>send('文本.doc',Buffer.from('plain text')),mismatch);
  console.log('PASS: DOC multipart, version binding, exact download, false extension rejection'+(fixtures?', real DOC/DOCX/XLS fixtures':''));
 }finally{
  if(previous)Object.defineProperty(crypto,'DigestStream',previous);else delete crypto.DigestStream;
 }
}
