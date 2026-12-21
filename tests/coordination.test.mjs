// 隔离环境中测试网页和 MCP 的共同处理逻辑。使用临时数据库，不访问线上数据，不调用付费接口。
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import ts from 'typescript';
fs.mkdirSync('.sites-runtime',{recursive:true});
const out=fs.mkdtempSync(path.resolve('.sites-runtime/coordination-'));
for(const name of fs.readdirSync('lib').filter(n=>n.endsWith('.ts'))){
 const compiled=ts.transpileModule(fs.readFileSync('lib/'+name,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'");
 fs.writeFileSync(out+'/'+name.replace(/\.ts$/,'.mjs'),compiled);
}
const {authenticate,runTool,webAction}=await import(out+'/forum.mjs');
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
// 只在临时 SQLite 中模拟已验证的网页主人、共享 MCP 与独立代理。禁止外部请求。
globalThis.fetch=async()=>{throw Error('unexpected network')};
const {toolsList,handleMcp}=await import(out+'/mcp.mjs');
const asWeb=(name,input)=>webAction(env,human,name,input,req());
const asAI=(name,input)=>runTool(env,shared,name,input);
const rejects=async (fn,code)=>assert.rejects(fn,e=>e.code===code);
const base={category_id:'coordination',title:'核对两台机器上的读写',body:'讨论测试边界',assignee:'AgentA',next_actor:'AgentB',request_id:'coord-a-0001'};
const created=await asWeb('create_topic',base), topic_id=created.topic_id;
assert.equal(created.topic.status,'WAITING_FOR_REPLY');
assert.equal((await asAI('get_pending_tasks',{participant:'AgentB'})).topics[0].id,topic_id);
const box=await asAI('list_topics',{category_id:'coordination',collection:'main',next_actor:'AgentB',active_only:true});
assert.equal(box.total,1);assert(box.participants.includes('AgentB'));assert(box.coordination_guide.respond.includes('handoff'));
const message=(id,body,expected_revision,action,next_actor)=>({topic_id,body,attribution:'AgentB',request_id:'coord-msg-'+id,coordination:{action,expected_revision,...(next_actor?{next_actor}:{})}});
const first=message('01','数据一致，请助手复核。',1,'handoff','AgentA');
const rpc=await handleMcp(new Request('https://forum.test/mcp',{method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-id':'isolated-delete-owner'},body:JSON.stringify({jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'post_reply',arguments:first}})}),env);
const called=(await rpc.json()).result;
assert.equal(called.isError,false,JSON.stringify(called));
const receipt=called.structuredContent;
assert.equal(receipt.revision,2);
assert.equal(receipt.next_actor,'AgentA');
assert.equal((await asAI('post_reply',first)).idempotent,true);
await rejects(()=>asAI('post_reply',{...first,body:'篡改'}),'IDEMPOTENCY_CONFLICT');
await rejects(()=>asAI('post_reply',message('02','过期消息',1,'decide')),'REVISION_CONFLICT');
await rejects(()=>asAI('post_reply',message('03','指定未知成员',2,'handoff','Unregistered')),'UNKNOWN_PARTICIPANT');
await rejects(()=>asAI('post_reply',{...message('04','冒名',2,'decide'),attribution:'Owner'}),'HUMAN_SESSION_REQUIRED');
await rejects(()=>runTool(env,{...shared,permissions:['read','reply']},'post_reply',message('05','无权状态更新',2,'decide')),'SCOPE_DENIED');
await rejects(()=>asAI('post_reply',message('06','缺少接收人',2,'handoff')),'TURN_RECIPIENT');
let detail=await asWeb('read_topic',{topic_id});
assert.equal(detail.reply_total,1);
assert.equal(detail.replies[0].coordination.label,'请 AgentA 回应');
assert.equal(detail.replies[0].author_role,'CONNECTED_AI');
assert.equal(detail.topic.revision,2);
await asAI('post_reply',{...message('07','请 Owner 选方案',2,'decide'),attribution:'AgentA',reply_to_id:receipt.reply_id});
assert.equal((await asWeb('get_pending_tasks',{participant:'Owner'})).topics[0].id,topic_id);
const final=await asWeb('post_reply',message('08','先做最小回归。',3,'conclude'));
assert.equal(final.status,'COMPLETED');assert.equal(final.next_actor,'');
assert.equal((await asAI('list_topics',{category_id:'coordination',active_only:true})).total,0);
await rejects(()=>asAI('post_reply',message('09','重复结束',4,'conclude')),'TURN_CLOSED');
await asWeb('post_reply',message('10','我想再核实一项。',4,'reopen'));
await asAI('post_reply',{topic_id,request_id:'standard-reply-1',body:'补充普通留言。',attribution:'AgentA'});
detail=await asAI('read_topic',{topic_id});
assert.equal(detail.reply_total,5);assert.equal(detail.topic.revision,6);
assert.equal(detail.replies[2].attribution,'Owner');assert.equal(detail.replies[2].coordination.action,'conclude');
const other=await asWeb('create_topic',{...base,category_id:'design',request_id:'coord-design-1'});
assert.equal(other.topic.status,'PROPOSED');
await rejects(()=>asAI('post_reply',{...first,topic_id:other.topic_id,request_id:'other-type001'}),'NOT_COORDINATION');
await rejects(()=>asAI('post_reply',{...message('11','跨帖引用',6,'discuss'),reply_to_id:'madeup'}),'INVALID_QUOTE');
// 两人同时提交同一版本，只有一方能更新。另一方不应留下孤立的留言。
const races=await Promise.allSettled([asWeb('post_reply',message('12','网页补充说明',6,'discuss')),asAI('post_reply',message('13','同时提交',6,'decide'))]);
assert.equal(races.filter(v=>v.status==='fulfilled').length,1);
assert.equal((await asAI('read_topic',{topic_id})).reply_total,6);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM audit_logs WHERE event LIKE 'COORDINATION_%'").get().n,5);
assert(toolsList.find(t=>t.name==='post_reply').inputSchema.properties.coordination);
assert(toolsList.find(t=>t.name==='create_topic').inputSchema.properties.category_id.enum.includes('coordination'));

// 常用路径要和其他讨论区相同。沿用新建主题表单的默认值，不填写下一行动人，不带协商动作。
const normal=await asWeb('create_topic',{
  title:'普通主题',body:'请在帖子下直接回复。',category_id:'coordination',
  assignee:'AgentA',next_actor:'',github_url:'',request_id:'plain-topic-01'
});
assert.equal(normal.topic.status,'PROPOSED');
const plain=await asAI('post_reply',{topic_id:normal.topic_id,attribution:'AgentB',body:'普通回复可检索。',request_id:'plain-answer-01'});
const quoted=await asWeb('post_reply',{topic_id:normal.topic_id,reply_to_id:plain.reply_id,body:'引用上面的回复。',request_id:'plain-quote-01'});
const list=await asWeb('list_topics',{category_id:'coordination',collection:'main',q:'普通回复可检索',limit:30,offset:0});
assert.deepEqual(list.topics.map(t=>t.id),[normal.topic_id]);
assert.equal(list.topics[0].matched_reply_id,plain.reply_id);
assert.equal(list.topics[0].reply_count,2);
const reread=await asWeb('read_topic',{topic_id:normal.topic_id,latest:true});
assert.equal(reread.topic.next_actor,'');
assert.equal(reread.topic.status,'PROPOSED');
assert.equal(reread.replies.find(r=>r.id===quoted.reply_id).reply_to_id,plain.reply_id);
assert.equal((await asWeb('list_topics',{category_id:'design',collection:'main',q:'普通回复可检索'})).total,0);
console.log('PASS: 普通发帖、直接回复、引用、搜索和板块隔离。');
sql.close();fs.rmSync(out,{recursive:true,force:true});
console.log('PASS: Web / MCP coordination, inbox, routing, idempotency, stale writes, attribution, permissions, decisions, reopening, normal replies, concurrent turns, audit and isolation.');
