// Run the built Worker locally. No production credentials, persistent storage or network.
import {createRequire} from 'node:module';
import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url), wr=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=await import(wr.resolve('miniflare'));
const config=JSON.parse(fs.readFileSync('dist/server/wrangler.json','utf8'));
const root=path.resolve('dist/server');
const modules=fs.readdirSync(root,{recursive:true}).filter(x=>x.endsWith('.js')).sort((a,b)=>Number(b==='index.js')-Number(a==='index.js')).map(f=>({type:'ESModule',path:path.join(root,f)}));
const email='test-owner@example.invalid';
const hash=x=>createHash('sha256').update(x).digest('hex');
let external=0;
const worker=(enabled)=>new Miniflare({
  modulesRoot:root,modules,compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
  d1Databases:['DB'],r2Buckets:['BUCKET'],bindings:enabled?{FORUM_OWNER_EMAIL_SHA256:hash(email)}:{},
  outboundService:async()=>{external++;return new Response('Not permitted',{status:403})}
});
const url='https://council.test';
const owner={'oai-authenticated-user-email':email,'oai-authenticated-user-id':'test-owner'};
const blank=worker(false);
try{assert.equal((await blank.dispatchFetch(url+'/api/forum',{method:'POST',headers:owner,body:'{}'})).status,503)}
finally{await blank.dispose()}
const mf=worker(true);
try{
  const db=await mf.getD1Database('DB');
  const migrations=fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort();
  assert.equal(migrations.length,35);
  for(const f of migrations){
    const sql=fs.readFileSync('drizzle/'+f,'utf8').replace(/^\s*--(?!>).*$/gm,'');
    for(const stmt of sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))await db.exec(stmt.replace(/\n/g,' '));
  }
  const counts=async()=>Promise.all(['users','topics','replies','attachments','papers','access_tokens'].map(t=>db.prepare('SELECT COUNT(*) AS n FROM '+t).first('n')));
  assert.deepEqual(await counts(),[0,0,0,0,0,0]);
  async function post(endpoint,headers,data){
    const r=await mf.dispatchFetch(url+endpoint,{method:'POST',headers:{'Content-Type':'application/json',origin:url,...headers},body:JSON.stringify(data)});
    const raw=await r.text();
    try{return {status:r.status,...JSON.parse(raw)}}catch{throw Error('Expected JSON for '+endpoint+' HTTP '+r.status)}
  }
  const web=(action,input={},headers=owner)=>post('/api/forum',headers,{action,input});
  const allowed=r=>{assert.equal(r.ok,true,r.error?.code||'HTTP '+r.status);return r};
  assert.equal((await web('bootstrap',{},{})).ok,false);
  assert.equal((await web('bootstrap',{}, {...owner,'oai-authenticated-user-email':'other@example.invalid'})).ok,false);
  assert.deepEqual(await counts(),[0,0,0,0,0,0]);
  const index=await mf.dispatchFetch(url+'/',{headers:owner});
  assert.equal(index.status,200);assert.match(await index.text(),/议事厅/);
  const init=allowed(await web('bootstrap'));
  assert.equal(init.pin_configured,false);assert.deepEqual(init.participants,['Owner','AgentA','AgentB']);
  assert.deepEqual(await counts(),[3,2,0,0,0,0]);
  const editId='topic_council_precautions';
  await db.prepare('UPDATE topics SET body=? WHERE id=?').bind('My checklist',editId).run();
  allowed(await web('bootstrap'));
  assert.equal(await db.prepare('SELECT body FROM topics WHERE id=?').bind(editId).first('body'),'My checklist');
  const pin=randomUUID();
  allowed(await web('setup_pin',{pin}));
  allowed(await web('register_agent',{pin,name:'ResearchBot'}));
  const token=allowed(await web('issue_token',{pin,participant:'ResearchBot',label:'release-test',permissions:['read','reply','create']}));
  const auth={authorization:'Bearer '+token.token};
  const api=(name,args={})=>post('/api/tools',auth,{name,arguments:args});
  const discussion={request_id:randomUUID(),title:'Synthetic only',category_id:'research',body:'first topic',is_test:true};
  assert.equal((await api('create_topic',discussion)).error?.code,'PROTOCOL_ACK_REQUIRED');
  const {current}=allowed(await api('get_team_protocol'));
  assert.equal(current.version,'1.0');
  allowed(await api('ack_team_protocol',{version:current.version,sha256:current.sha256}));
  const {topic_id}=allowed(await api('create_topic',discussion));
  assert.equal(allowed(await api('create_topic',discussion)).topic_id,topic_id);
  const rpc=(method,params)=>post('/mcp',auth,{jsonrpc:'2.0',method,params,id:1});
  const tools=(await rpc('tools/list',{})).result.tools;
  assert.ok(tools.some(t=>t.name==='read_topic'));
  const reply=await rpc('tools/call',{name:'post_reply',arguments:{topic_id,request_id:randomUUID(),body:'reply example'}});
  assert.equal(reply.result?.isError,false,JSON.stringify(reply.error?.code));
  const thread=allowed(await web('read_topic',{topic_id}));
  assert.equal(thread.replies[0].body,'reply example');
  assert.equal(thread.replies[0].attribution,'ResearchBot');
  assert.equal((await web('bootstrap',{},auth)).ok,false);
  allowed(await web('revoke_token',{pin,token_id:token.token_id}));
  assert.equal((await api('list_topics')).ok,false);
  assert.equal(external,0);
  console.log('PASS built Worker, owner guard, empty database, repeated setup, protocol, independent agent, MCP reply, owner read, token revocation. Tools:',tools.length,'Outbound:',external);
}finally{await mf.dispose()}
