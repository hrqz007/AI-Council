// A first install over loopback, including process restart and cold restore. No cloud account.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import {join} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {database,sha} from '../selfhost/storage.mjs';

const root=fs.mkdtempSync(join(os.tmpdir(),'council-'));
const data=join(root,'original'), backup=join(root,'backup'), restored=join(root,'restored');
const probe=net.createServer();
probe.listen(0,'127.0.0.1');await once(probe,'listening');
const port=probe.address().port;
probe.close();await once(probe,'close');
const origin='http://127.0.0.1:'+port;
const env={PATH:process.env.PATH,HOME:root,COUNCIL_PORT:String(port),COUNCIL_DATA:data,LANG:'C.UTF-8'};
function run(command,argument,success=true) {
  const p=spawnSync('bash',['scripts/selfhost.sh',command,...(argument?[argument]:[])],{env,encoding:'utf8',timeout:20000});
  assert.equal(p.status===0,success,'Unexpected '+command+' result '+p.stderr.slice(-350));
}
let child,log='';
async function start() {
  child=spawn('bash',['scripts/selfhost.sh','start'],{env});
  log='';
  for(const s of [child.stdout,child.stderr]) s.on('data',b=>{log=(log+b).slice(-1200);});
  for(let i=0;i<200;i++) {
    if(child.exitCode!==null) break;
    if(log.includes('ready on loopback') && (await request('/healthz')).ok) return;
    await sleep(60);
  }
  throw Error('Server did not start: '+log);
}
async function stop() {
  if(child && child.exitCode===null) {
    const end=once(child,'exit');
    child.kill('SIGTERM');
    assert.equal((await end)[0],0);
  }
  child=null;
}
const request=(path,headers={},body,method=body?'POST':'GET')=>fetch(origin+path,{headers,method,body,redirect:'manual',signal:AbortSignal.timeout(30000)});
const post=(path,headers,v)=>request(path,{'content-type':'application/json',...headers},JSON.stringify(v));
const form=(fields)=>request('/login',{origin},new URLSearchParams(fields));
const cookie=r=>r.headers.get('set-cookie').split(';')[0];
const ok=async res=>{
  const r=await res,j=await r.json();
  assert.equal(j.ok,true,'HTTP '+r.status+' '+j.error?.code);
  return j;
};
let owner;
const web=(action,input={})=>ok(post('/api/forum',owner,{action,input}));
const api=(auth,name,args={})=>post('/api/tools',auth,{name,arguments:args});
const rpc=(auth,method,params={})=>post('/mcp',auth,{jsonrpc:'2.0',method,params,id:1});
const password=randomUUID(),pin=randomUUID();

try {
  run('init'); run('init',null,false);
  const db=database(data);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM topics').first('n'),0);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM d1_migrations').first('n'),35);
  const insert=db.prepare("INSERT INTO settings(key,value) VALUES('test-rollback','ok')");
  await assert.rejects(db.batch([insert,insert]));
  assert.equal(await db.prepare("SELECT * FROM settings WHERE key='test-rollback'").first(),null);
  db.close();
  await start();
  run('backup',backup,false); run('start',null,false);
  assert.equal((await request('/')).status,303);
  assert.equal((await request('/login')).headers.get('referrer-policy'),'same-origin');
  assert.equal((await post('/api/forum',{origin,'oai-authenticated-user-id':'mock','oai-authenticated-user-email':'test@example.invalid'},{action:'bootstrap'})).status,401);
  assert.equal((await rpc({},'tools/list')).status,401);
  const code=fs.readFileSync(join(data,'setup.key'),'utf8').trim();
  assert.equal((await form({password,confirm:password,code:'invalid'})).status,401);
  const login=await form({code,password,confirm:password});
  assert.equal(login.status,303);
  assert(!fs.existsSync(join(data,'setup.key')));
  assert(!fs.readFileSync(join(data,'identity.json'),'utf8').includes(password));
  owner={cookie:cookie(login),origin};
  assert.equal((await request('/',owner)).status,200);
  assert.equal((await post('/api/forum',{...owner,origin:'https://outside.invalid'},{action:'bootstrap'})).status,403);
  assert.equal((await rpc(owner,'tools/list')).status,401);
  const boot=await web('bootstrap');
  assert(boot.self_hosted && !boot.pin_configured);
  const quota=await web('get_storage_usage');
  assert.equal(quota.transfer_capabilities.https_multipart_upload.site_auth_required,false);
  assert.equal(quota.transfer_capabilities.automatic_pdf_fetch.available,false);
  await web('setup_pin',{pin});
  const unlocked=await post('/api/forum',owner,{action:'unlock_approval',input:{pin}});
  assert.equal(unlocked.status,200);
  const elevated={...owner,cookie:owner.cookie+'; '+cookie(unlocked)};
  assert((await ok(post('/api/forum',elevated,{action:'bootstrap'}))).approval_session);
  await web('register_agent',{pin,name:'SampleBot'});
  const token=await web('issue_token',{pin,participant:'SampleBot',label:'synthetic',permissions:['read','create','reply']});
  const auth={authorization:'Bearer '+token.token};
  const readKey=await web('issue_token',{pin,participant:'AgentB',label:'observer',permissions:['read']});
  const readAuth={authorization:'Bearer '+readKey.token};
  const readProtocol=(await ok(api(readAuth,'get_team_protocol'))).current;
  await ok(api(readAuth,'ack_team_protocol',{version:readProtocol.version,sha256:readProtocol.sha256}));
  assert.equal((await (await api(readAuth,'create_topic',{request_id:randomUUID(),title:'read only',body:'example',category_id:'research',is_test:true})).json()).error.code,'SCOPE_DENIED');
  assert.equal((await post('/api/forum',{...owner,...auth},{action:'bootstrap'})).status,403);
  const init=(await (await rpc(auth,'initialize',{protocolVersion:'2025-11-25'})).json()).result;
  assert.equal(init.serverInfo.version,'1.1.0');
  const tools=(await (await rpc(auth,'tools/list')).json()).result.tools;
  assert(tools.some(t=>t.name==='read_topic'));
  const draft={title:'自托管验收',body:'雨量记录',category_id:'research',request_id:randomUUID(),is_test:true};
  assert.equal((await (await api(auth,'create_topic',draft)).json()).error.code,'PROTOCOL_ACK_REQUIRED');
  const {current}=await ok(api(auth,'get_team_protocol'));
  await ok(api(auth,'ack_team_protocol',{version:current.version,sha256:current.sha256}));
  const {topic_id}=await ok(api(auth,'create_topic',draft));
  assert.equal((await ok(api(auth,'create_topic',draft))).topic_id,topic_id);
  const secret=join(root,'client.credential');
  fs.writeFileSync(secret,token.token,{mode:0o600});
  const bridge=(url)=>new Promise((resolve,reject)=>{
    const proc=spawn('python3',['-B','clients/selfhost_stdio.py'],{env:{...env,FORUM_URL:url,FORUM_AGENT_TOKEN_FILE:secret}});
    let data='';
    proc.stdout.on('data',b=>{data+=b});
    proc.once('error',reject);
    proc.once('close',status=>resolve({status,data}));
    const send=msg=>proc.stdin.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n');
    send({method:'initialize',id:10,params:{protocolVersion:'2025-11-25'}});
    send({method:'notifications/initialized',params:{}});
    send({method:'tools/list',id:11});
    send({method:'tools/call',id:12,params:{name:'read_topic',arguments:{topic_id}}});
    proc.stdin.end();
  });
  const stdio=await bridge(origin);
  assert.equal(stdio.status,0);
  assert(!stdio.data.includes(token.token));
  const results=stdio.data.trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(results.map(r=>r.id),[10,11,12]);
  assert.equal(results[1].result.tools.length,tools.length);
  assert.equal(results[2].result.structuredContent.topic.title,draft.title);
  assert.notEqual((await bridge('http://outside.invalid')).status,0);
  const reply={topic_id,body:'Synthetic weather data',request_id:randomUUID()};
  const msg=await (await rpc(auth,'tools/call',{name:'post_reply',arguments:reply})).json();
  assert.equal(msg.result?.isError,false);
  const reply_id=msg.result.structuredContent.reply_id;
  assert(reply_id);
  assert.equal((await ok(api(readAuth,'read_topic',{topic_id}))).replies[0].attribution,'SampleBot');
  await web('revoke_token',{pin,token_id:readKey.token_id});
  const small=await ok(api(auth,'upload_attachment',{topic_id,reply_id,filename:'note.txt',text_content:'测试文本',request_id:randomUUID()}));
  assert.equal(small.attachment.state,'READY');
  const bytes=Buffer.alloc(5*1024*1024+31,65);
  const up=await ok(api(auth,'upload_attachment',{topic_id,reply_id,filename:'weather.txt',size_bytes:bytes.length,sha256:sha(bytes),request_id:randomUUID()}));
  for(let i=0;i<2;i++) await ok(request(up.upload_path+'?part='+(i+1),auth,bytes.subarray(i*up.chunk_bytes,(i+1)*up.chunk_bytes),'PUT'));
  const saved=await ok(api(auth,'complete_upload',{attachment_id:up.attachment_id}));
  assert.equal(saved.attachment.sha256,sha(bytes));
  const manifest=await ok(api(auth,'get_attachment_download',{attachment_id:up.attachment_id}));
  const block=await ok(api(auth,'read_attachment_chunk',{attachment_id:up.attachment_id,file_version:manifest.file_version,offset:bytes.length-40,length:40}));
  assert.equal(block.chunk_sha256,sha(bytes.subarray(-40)));
  assert(!log.includes(token.token) && !log.includes(password) && !log.includes(code));
  assert.equal((await request('/logout',owner,'logout')).status,303);
  assert.equal((await request('/',owner)).status,303);
  await stop();
  run('backup',backup);
  run('restore',backup,false);
  env.COUNCIL_DATA=restored;
  run('restore',backup);
  for (const directory of [data,restored]) {
    env.COUNCIL_DATA=directory;
    await start();
    assert.equal((await request('/',owner)).status,303);
    assert.equal((await form({password:randomUUID()})).status,401);
    const session=await form({password});
    assert.equal(session.status,303);
    owner={cookie:cookie(session),origin};
    const thread=await web('read_topic',{topic_id});
    assert.equal(thread.replies.length,1);
    assert.equal(thread.replies[0].body,reply.body);
    const download=await request(up.upload_path,auth);
    assert.equal(download.status,200);
    assert.equal(sha(Buffer.from(await download.arrayBuffer())),sha(bytes));
    await web('revoke_token',{pin,token_id:token.token_id});
    assert.equal((await rpc(auth,'tools/list')).status,401);
    assert.equal((await api(auth,'list_topics')).status,401);
    await stop();
  }
  fs.appendFileSync(join(backup,'identity.json'),' ');
  env.COUNCIL_DATA=join(root,'failed');
  run('restore',backup,false);
  assert(!fs.existsSync(env.COUNCIL_DATA));
  console.log('PASS Linux login, session, lock, transaction, MCP tools',tools.length,'stdio, read-only peer, protocol, reply, multipart',bytes.length,'bytes, range, restart, verified restore, revocation, tamper rejection');
} catch(err) {
  console.error(log.replace(/[a-f0-9-]{32,}/gi,'[redacted]'));
  throw err;
} finally {
  await stop();
  fs.rmSync(root,{recursive:true,force:true});
}
