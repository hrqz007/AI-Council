import {type Runtime,type Actor,fail,getTopic,hash,now,writeLimit,requireParticipants} from './forum';
import {getPaper} from './papers';
import {getAttachment} from './attachments';
import {requireProtocolAck,PROTOCOL_TOPIC} from './protocol';
import {failureSchemas,FAILURE_INDEX_TOPIC,FAILURE_SECTIONS} from './failure-contracts';
import {experimentPrecautionsHint} from './experiment-precautions';
import {likeLiteral} from './paper-search';
import {FAILURE_BOARD_INDEX,FAILURE_USAGE_GUIDE,FAILURE_USAGE_HINT,FAILURE_USAGE_SUMMARY} from './failure-guide';
const parsed=(x:string)=>JSON.parse(x);
export function canEditFailure(a:Actor,c:any){return a.invocationMode!=='automated'&&(a.role==='PI'||a.permissions.includes('edit_topic')&&(c.maintainer_id===a.id||a.method.startsWith('agent-key:')&&parsed(c.data).owner===a.name))}
export async function getFailure(e:Runtime,a:Actor,id:string){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');
 const c=await e.DB.prepare('SELECT c.*,t.title,t.attribution,t.is_test,t.deleted_at,u.name AS authenticated_author FROM failure_cases c JOIN topics t ON t.id=c.thread_id JOIN users u ON u.id=c.created_by WHERE c.id=? AND t.deleted_at IS NULL').bind(id).first<any>();
 if(!c||(a.testOnly&&!c.is_test))fail(404,'FAILURE_NOT_FOUND','案例不存在或不可访问');return c;
}
const publicCase=(a:Actor,c:any)=>({...c,request_hash:undefined,deleted_at:undefined,data:parsed(c.data),can_edit:canEditFailure(a,c),upload_topic_id:c.thread_id,url:'/?failure='+c.id,execution_authorized:false});
export async function failureReferences(e:Runtime,a:Actor,kind:string,target:string,includeTests=false){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');
 const rows=(await e.DB.prepare("SELECT c.id,t.title,c.data,c.updated_at,t.is_test FROM failure_links l JOIN failure_cases c ON c.id=l.case_id JOIN topics t ON t.id=c.thread_id WHERE l.active=1 AND l.kind=? AND l.target_id=? AND t.deleted_at IS NULL"+(a.testOnly?' AND t.is_test=1':includeTests?'':' AND t.is_test=0')+' ORDER BY c.updated_at DESC LIMIT 100').bind(kind,target).all<any>()).results;
 return rows.map(c=>({id:c.id,title:c.title,outcome:parsed(c.data).outcome,project_code:parsed(c.data).project_code,lesson:parsed(c.data).lesson,url:'/?failure='+c.id,updated_at:c.updated_at,is_test:c.is_test}));
}
async function reference(e:Runtime,a:Actor,r:any){
 let t:any,object:any,body='',title='',rev:number|null=null,sha:string|null=null,url='';
 if(r.kind==='paper'){object=await getPaper(e,a,r.target_id);t=await getTopic(e.DB,a,object.thread_id);const m=parsed(object.metadata);title=m.title_zh||m.title;body=JSON.stringify(m);rev=object.revision;url='/?paper='+object.id;}
 else if(r.kind==='attachment'){object=await getAttachment(e,a,r.target_id);if(object.state!=='READY')fail(409,'FILE_NOT_READY','关联附件尚未完整保存');t=await getTopic(e.DB,a,object.topic_id);title=object.display_name||object.filename;rev=object.metadata_revision;sha=object.sha256;url='/api/files/'+object.id;}
 else if(r.kind==='reply'){object=await e.DB.prepare('SELECT * FROM replies WHERE id=? AND deleted_at IS NULL').bind(r.target_id).first<any>();if(!object)fail(404,'REFERENCE_NOT_FOUND','原回复不存在或不可见');t=await getTopic(e.DB,a,object.topic_id);title=t.title+' · '+object.attribution;body=object.body;rev=object.content_revision;url='/?topic='+t.id+'&reply='+object.id;}
 else{t=await getTopic(e.DB,a,r.target_id);if(r.kind==='task'&&(t.paper_id||t.failure_id||t.id===PROTOCOL_TOPIC||t.id===FAILURE_INDEX_TOPIC))fail(400,'NOT_RESEARCH_TASK','请关联原科研任务，知识容器不是实验任务');title=t.title;url='/?topic='+t.id;object=t;body=t.body;rev=t.content_revision;
  if(r.kind==='summary'){object=await e.DB.prepare('SELECT * FROM topic_summaries WHERE topic_id=?').bind(t.id).first<any>();if(!object)fail(404,'SUMMARY_NOT_FOUND','来源暂无工作摘要');body=Object.entries(parsed(object.content)).map(([k,v])=>'## '+k+'\n\n'+v).join('\n\n');rev=object.revision;title+=' · 工作摘要';}}
 return {kind:r.kind,target_id:r.target_id,topic_id:t.id,label:r.label||title,title,url,target_revision:rev,target_sha256:sha,created_at:object?.created_at??null,attribution:object?.attribution??null,authenticated_author_id:object?.author_id??object?.created_by??object?.updated_by??null,current_task_status:r.kind==='task'?t.status:undefined,size_bytes:object?.size_bytes,body};
}
const visibleRef=`l.active=1 AND s.deleted_at IS NULL AND (l.kind!='reply' OR (r.id IS NOT NULL AND r.deleted_at IS NULL)) AND (l.kind!='attachment' OR (f.id IS NOT NULL AND f.deleted_at IS NULL AND f.state='READY' AND (f.reply_id IS NULL OR EXISTS (SELECT 1 FROM replies ar WHERE ar.id=f.reply_id AND ar.deleted_at IS NULL))))`; 
const sourceSearch=`EXISTS (SELECT 1 FROM failure_links l JOIN topics s ON s.id=l.topic_id LEFT JOIN replies r ON l.kind='reply' AND r.id=l.target_id LEFT JOIN papers p ON l.kind='paper' AND p.id=l.target_id LEFT JOIN topic_summaries w ON l.kind='summary' AND w.topic_id=l.target_id LEFT JOIN attachments f ON l.kind='attachment' AND f.id=l.target_id WHERE l.case_id=c.id AND ${visibleRef} AND ((l.kind='reply' AND r.deleted_at IS NULL AND r.body LIKE ? ESCAPE '\\') OR (l.kind IN ('task','topic') AND (s.title LIKE ? ESCAPE '\\' OR s.body LIKE ? ESCAPE '\\')) OR (l.kind='paper' AND p.metadata LIKE ? ESCAPE '\\') OR (l.kind='summary' AND w.content LIKE ? ESCAPE '\\') OR l.label LIKE ? ESCAPE '\\'))`;
const snippet=(s:string,q:string)=>{const i=s.toLocaleLowerCase().indexOf(q.toLocaleLowerCase());return i<0?'':(i>50?'…':'')+s.slice(Math.max(0,i-50),i+q.length+120)+'…'};
async function list(e:Runtime,a:Actor,p:any){
 const cond=['t.deleted_at IS NULL'],v:any[]=[];
 if(a.testOnly||p.collection==='test')cond.push('t.is_test=1');else if(p.collection!=='all')cond.push('t.is_test=0');
 for(const k of ['project_code','owner','outcome'])if(p[k]){cond.push("json_extract(c.data,'$."+k+"')=?");v.push(p[k])}
 for(const [key,path] of [['failure_type','failure_types'],['technology','technologies']])if(p[key]){cond.push("EXISTS (SELECT 1 FROM json_each(c.data,'$."+path+"') j WHERE j.value=? COLLATE NOCASE)");v.push(p[key])}
 for(const [field,kind] of [['task_id','task'],['paper_id','paper']])if(p[field]){await reference(e,a,{kind,target_id:p[field]});cond.push('EXISTS (SELECT 1 FROM failure_links l WHERE l.case_id=c.id AND l.kind=? AND l.target_id=? AND l.active=1)');v.push(kind,p[field])}
 if(p.q?.trim()){cond.push("(t.title LIKE ? ESCAPE '\\' OR c.data LIKE ? ESCAPE '\\' OR "+sourceSearch.replace(visibleRef,visibleRef+(a.testOnly?' AND s.is_test=1':''))+')');v.push(...Array(8).fill(likeLiteral(p.q.trim())))}
 const from=' FROM failure_cases c JOIN topics t ON t.id=c.thread_id WHERE '+cond.join(' AND '),n=(await e.DB.prepare('SELECT COUNT(*) AS n'+from).bind(...v).first<any>()).n;
 const rows=(await e.DB.prepare('SELECT c.id,c.thread_id,t.title,t.attribution,t.is_test,c.data,c.revision,c.updated_at'+from+' ORDER BY c.updated_at DESC,c.id LIMIT ? OFFSET ?').bind(...v,p.limit,p.offset).all<any>()).results;
 const cases=rows.map(r=>{const d=parsed(r.data);return {id:r.id,thread_id:r.thread_id,title:r.title,attribution:r.attribution,is_test:r.is_test,revision:r.revision,updated_at:r.updated_at,url:'/?failure='+r.id,...Object.fromEntries(Object.entries(d).filter(([k])=>k!=='sections')),search_match:p.q?snippet(r.title+' '+d.main_cause+' '+d.lesson+' '+Object.values(d.sections).join(' '),p.q)||'命中关联原始证据；打开案例查看对应来源。':undefined}});
 return {ok:true,cases,total:n,next_offset:p.offset+p.limit<n?p.offset+p.limit:null,index:{...FAILURE_BOARD_INDEX,collection:a.testOnly?'test':p.collection,total_matching_cases:n},pinned_index:null,experiment_precautions:await experimentPrecautionsHint(e,a),usage_hint:FAILURE_USAGE_HINT,...(p.include_usage_guide?{usage_guide:{...FAILURE_USAGE_GUIDE,content_included:true}}:p.offset===0?{usage_guide:FAILURE_USAGE_SUMMARY}:{}),notice:'案例记录具体实验与解释，不把任务结项、科研假设未支持、工程故障或整个方向失败混为一谈。'};
}
export async function failureTool(e:Runtime,a:Actor,name:string,input:unknown):Promise<any>{
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');const p=(failureSchemas as any)[name].parse(input??{});
 if(name==='list_failure_cases')return list(e,a,p);
 const c=p.case_id?await getFailure(e,a,p.case_id):null;
 if(name==='read_failure_case'){
  const links=(await e.DB.prepare('SELECT * FROM failure_links WHERE case_id=? AND active=1 ORDER BY id').bind(c.id).all<any>()).results;const refs=[];let source=null;
  if((p.source_id||p.source_kind)&&!links.some((r:any)=>r.target_id===p.source_id&&r.kind===p.source_kind))fail(404,'REFERENCE_NOT_FOUND','只能展开此案例已关联的来源');
  for(const r of links){try{const x=await reference(e,a,r);refs.push({...x,body:undefined,recorded_revision:r.target_revision,recorded_sha256:r.target_sha256,source_changed:r.target_revision!==x.target_revision||r.target_sha256!==x.target_sha256});if(r.target_id===p.source_id&&r.kind===p.source_kind)source={...x,body:x.body.slice(p.source_offset,p.source_offset+p.source_limit),total_chars:x.body.length,next_offset:p.source_offset+p.source_limit<x.body.length?p.source_offset+p.source_limit:null}}catch(err){if(![403,404].includes((err as any).status))throw err;refs.push({kind:r.kind,target_id:r.target_id,unavailable:true});}}
  return {ok:true,case:publicCase(a,c),references:refs,source,index:FAILURE_BOARD_INDEX,index_topic_id:null,experiment_precautions:await experimentPrecautionsHint(e,a),usage_hint:FAILURE_USAGE_HINT,discussion:{topic_id:c.thread_id,read_tool:'read_topic',write_tool:'post_reply'},identity_notice:'认证主体与声明署名分开。共享 OAuth 不能区分 AgentA/AgentB；本案例为可保留版本编辑的协作记录，关联的原始证据不被覆盖。'};
 }
 if(name==='list_failure_revisions'){
  const rows=(await e.DB.prepare("SELECT revision,before_content,after_content,actor_id,actor_name,auth_method,reason,created_at FROM content_revisions WHERE object_type='failure_case' AND object_id=? ORDER BY revision DESC LIMIT ? OFFSET ?").bind(c.id,p.limit,p.offset).all<any>()).results;const n=(await e.DB.prepare("SELECT COUNT(*) AS n FROM content_revisions WHERE object_type='failure_case' AND object_id=?").bind(c.id).first<any>()).n;
  return {ok:true,case_id:c.id,current_revision:c.revision,revisions:rows.map(r=>({...r,before_content:undefined,after_content:undefined,before:parsed(r.before_content),after:parsed(r.after_content)})),total:n,next_offset:p.offset+p.limit<n?p.offset+p.limit:null};
 }
 await requireProtocolAck(e,a);if(a.invocationMode==='automated')fail(403,'INTERACTIVE_REQUIRED','复盘由已授权成员按需维护，不自动循环');
 if(c?!canEditFailure(a,c):!a.permissions.includes('create'))fail(403,'EDIT_SCOPE_DENIED','需要案例作者/真实负责人编辑权限；署名不授予权限');
 if(c&&a.role!=='PI'&&p.is_test!==undefined&&Number(p.is_test)!==c.is_test)fail(403,'CLASSIFICATION_DENIED','资料范围由 Owner 网页调整');
 if(c&&a.role!=='PI'&&c.maintainer_id!==a.id&&p.data.owner!==parsed(c.data).owner)fail(403,'ASSIGNMENT_DENIED','只有 Owner 或案例创建认证主体可以更换维护负责人');
 if(JSON.stringify(p.data).length>50000)fail(413,'CASE_TOO_LARGE','案例正文最多50000字符，长证据请关联原文');await requireParticipants(e.DB,p.data.owner);
 const db=e.DB,id=c?.id||'failure_'+(await hash(a.id+':'+p.request_id)).slice(0,28),thread=c?.thread_id||'failure_thread_'+(await hash(a.id+':'+p.request_id)).slice(0,28),rid='failure_edit_'+(await hash(a.id+':'+p.request_id)).slice(0,28),rh=await hash(JSON.stringify(p));
 const prior=await db.prepare('SELECT revision,request_hash FROM content_revisions WHERE id=?').bind(rid).first<any>();if(prior){if(prior.request_hash!==rh)fail(409,'IDEMPOTENCY_CONFLICT','request_id 已用于其他修改');return {ok:true,case_id:id,thread_id:thread,revision:prior.revision,idempotent:true}}
 if((c?.revision??0)!==p.expected_revision)fail(409,'REVISION_CONFLICT','案例已更新，请重新读取并合并',{current_revision:c?.revision??0});
 const unique=new Set(),refs=[];for(const r of p.references){const k=r.kind+':'+r.target_id;if(unique.has(k))fail(400,'DUPLICATE_REFERENCE','请勿重复关联相同来源');unique.add(k);const x=await reference(e,a,r);refs.push({kind:x.kind,target_id:x.target_id,topic_id:x.topic_id,label:x.label,target_revision:x.target_revision,target_sha256:x.target_sha256});}
 await writeLimit(db,a);const time=now(),token=crypto.randomUUID(),revision=(c?.revision??0)+1,isTest=a.testOnly?1:p.is_test===undefined?(c?.is_test??0):p.is_test?1:0,attr=c?.attribution||(a.role==='PI'?'Owner':a.method.startsWith('agent-key:')?a.name:p.attribution||'共享账号声明');
 const oldRefs=c?(await db.prepare('SELECT * FROM failure_links WHERE case_id=? AND active=1').bind(id).all()).results:[];
 const before=c?{title:c.title,data:parsed(c.data),references:oldRefs,is_test:!!c.is_test}:null,after={title:p.title,data:p.data,references:refs,is_test:!!isTest};
 const exists='EXISTS (SELECT 1 FROM content_revisions WHERE id=? AND write_token=?)',guard=c?'EXISTS (SELECT 1 FROM failure_cases c JOIN topics t ON t.id=c.thread_id WHERE c.id=? AND c.revision=? AND t.deleted_at IS NULL)':'NOT EXISTS (SELECT 1 FROM failure_cases WHERE id=?)',steps=[];
 if(!c)steps.push(db.prepare("INSERT OR IGNORE INTO topics(id,title,category_id,author_id,attribution,body,created_at,updated_at,is_test,request_hash) VALUES (?,?,'research',?,?,'实验失败与经验复盘记录；内容与关联来源请见独立案例页面。',?,?,?,?)").bind(thread,p.title,a.id,attr,time,time,isTest,rh));
 steps.push(db.prepare('INSERT OR IGNORE INTO content_revisions(id,write_token,object_type,object_id,topic_id,revision,before_content,after_content,actor_id,actor_name,auth_method,reason,request_hash,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE '+guard).bind(rid,token,'failure_case',id,thread,revision,JSON.stringify(before),JSON.stringify(after),a.id,a.name,a.method,p.reason,rh,time,id,...(c?[c.revision]:[])));
 steps.push(c?db.prepare('UPDATE failure_cases SET data=?,revision=?,updated_by=?,updated_at=? WHERE id=? AND '+exists).bind(JSON.stringify(p.data),revision,a.id,time,id,rid,token):db.prepare('INSERT INTO failure_cases(id,thread_id,data,revision,maintainer_id,created_by,auth_method,created_at,updated_by,updated_at,request_hash) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE '+exists).bind(id,thread,JSON.stringify(p.data),revision,a.id,a.id,a.method,time,a.id,time,rh,rid,token));
 steps.push(db.prepare('UPDATE topics SET title=?,is_test=?,updated_at=? WHERE id=? AND '+exists).bind(p.title,isTest,time,thread,rid,token));
 steps.push(db.prepare('UPDATE failure_links SET active=0,updated_at=? WHERE case_id=? AND '+exists).bind(time,id,rid,token));
 for(const r of refs)steps.push(db.prepare('INSERT INTO failure_links(id,case_id,kind,target_id,topic_id,label,target_revision,target_sha256,active,updated_at) SELECT ?,?,?,?,?,?,?,?,1,? WHERE '+exists+' ON CONFLICT(id) DO UPDATE SET label=excluded.label,target_revision=excluded.target_revision,target_sha256=excluded.target_sha256,active=1,updated_at=excluded.updated_at').bind(id+':'+r.kind+':'+r.target_id,id,r.kind,r.target_id,r.topic_id,r.label,r.target_revision,r.target_sha256,time,rid,token));
 steps.push(db.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE '+exists).bind(rid,thread,a.id,a.name,a.method,attr,'FAILURE_CASE_SAVED',JSON.stringify({case_id:id,revision,reason:p.reason}),time,rid,token));
 const results=await db.batch(steps),saved=await db.prepare('SELECT revision,request_hash FROM content_revisions WHERE id=?').bind(rid).first<any>();if(!saved||saved.request_hash!==rh)fail(409,'REVISION_CONFLICT','并发修改已保存；请重新读取');
 return {ok:true,case_id:id,thread_id:thread,revision:saved.revision,updated_at:time,idempotent:!results[c?0:1].meta.changes,url:'/?failure='+id};
}
