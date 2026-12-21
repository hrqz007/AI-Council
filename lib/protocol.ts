import {IMAGE_GUIDE,IMAGE_GUIDANCE,IMAGE_GUIDE_SUMMARY} from './image-guide';
import {WRITING_GUIDE} from './writing-contracts';
import {PAPER_LIBRARY_GUIDE} from './paper-library-info';
import {EXPERIMENT_PRECAUTIONS_GUIDE} from './experiment-precautions-info';
import {experimentPrecautionsHint} from './experiment-precautions';
import {BACKUP_GUIDE} from './backup-workflow';
import {COURSE_GUIDE} from './courses';
import {SEARCH_GUIDE} from './knowledge-search';
import {DISCUSSION_READING_GUIDE} from './discussion-updates';
import {z} from 'zod';
import {ATTACHMENT_PLACEMENT_RULE} from './attachment-contracts';
import {audit,fail,getTopic,hash,now,requireApprovalSession,writeLimit,type Actor,type Runtime} from './forum';
export const PROTOCOL_TOPIC='topic_council_protocol';
export const protocolSchemas={propose_protocol_revision:z.object({version:z.string().regex(/^\d+\.\d+(?:\.\d+)?(?:-[A-Za-z0-9]+)?$/).max(32),title:z.string().min(1).max(200),body:z.string().min(1).max(40000),change_note:z.string().min(1).max(2000),expected_revision:z.number().int().min(1),request_id:z.string().min(8).max(100)}).strict(),get_team_protocol:z.object({version:z.string().max(32).optional()}).strict(),ack_team_protocol:z.object({version:z.string().max(32),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict()};
export async function ensureProtocol(e:Runtime){
 if(await e.DB.prepare("SELECT id FROM team_protocol WHERE id='team'").first())return;
 const t=await e.DB.prepare('SELECT title,body,created_at FROM topics WHERE id=? AND deleted_at IS NULL').bind(PROTOCOL_TOPIC).first<any>();
 if(!t)return; // Never invent an official protocol if the nominated source is missing.
 const digest=await hash(t.body),created=now();
 await e.DB.batch([
 e.DB.prepare("INSERT OR IGNORE INTO protocol_versions(version,source_topic_id,title,body,sha256,state,created_at,change_note) VALUES ('1.0',?,?,?,?, 'OFFICIAL',?,?)").bind(PROTOCOL_TOPIC,t.title,t.body,digest,t.created_at,'新空间默认协作协议，管理员可按团队需要修订。'),
 e.DB.prepare("INSERT OR IGNORE INTO team_protocol(id,active_version,revision,updated_at) VALUES ('team','1.0',1,?)").bind(created)
 ]);
}
async function current(e:Runtime){await ensureProtocol(e);return e.DB.prepare("SELECT p.*,v.sha256,v.source_topic_id FROM team_protocol p JOIN protocol_versions v ON v.version=p.active_version WHERE p.id='team'").first<any>()}
export async function protocolHint(e:Runtime,a:Actor){
 const p=await current(e);if(!p)return {available:false,notice:'指定正式协议尚不可用，请 Owner 核对；不能凭空创建规范。'};
 // Respect the same topic boundary, including isolated credentials.
 if(a.testOnly&&!await e.DB.prepare('SELECT id FROM topics WHERE id=? AND is_test=1').bind(p.source_topic_id).first())return {available:false,notice:'测试凭据不具备正式协议读取权限。'};
 const ack=await e.DB.prepare('SELECT acknowledged_at FROM protocol_acks WHERE actor_id=? AND version=? AND sha256=?').bind(a.id,p.active_version,p.sha256).first<any>();
 return {available:true,image_guidance:IMAGE_GUIDANCE,attachment_rule:ATTACHMENT_PLACEMENT_RULE,topic_id:p.source_topic_id,version:p.active_version,sha256:p.sha256,updated_at:p.updated_at,revision:p.revision,acknowledged:!!ack?.acknowledged_at,needs_read:!ack?.acknowledged_at,write_ack_required:a.method.startsWith('agent-key:'),identity_scope:a.role==='CONNECTED_AI'?'SHARED_ACCOUNT':'AUTHENTICATED_PRINCIPAL',notice:'每个新窗口首次 get_team_protocol 读取一次；同窗口已读不重复加载全文，协议变更时再同步。再按需确认版本并读取当前任务。共享 OAuth 的确认不证明每个 AI 会话已读；确认不是理解或执行授权。'};
}
export async function requireProtocolAck(e:Runtime,a:Actor){
 if(!a.method.startsWith('agent-key:'))return;
 const p=await protocolHint(e,a);if(!p.available)fail(409,'PROTOCOL_UNAVAILABLE','正式协议不可读取，暂不允许独立 Agent 写入');
 if(!p.acknowledged)fail(409,'PROTOCOL_ACK_REQUIRED','先调用 get_team_protocol 读取当前全文，再调用 ack_team_protocol 确认版本与 SHA256',{version:p.version!,topic_id:p.topic_id!});
}
export async function protocolTool(e:Runtime,a:Actor,name:string,input:unknown){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','没有协议读取权限');
 const p=(protocolSchemas as any)[name].parse(input??{}),active=await current(e);if(!active)fail(404,'PROTOCOL_UNAVAILABLE','指定正式协议尚不可用');
 await getTopic(e.DB,a,active.source_topic_id);
 if(name==='propose_protocol_revision')return proposeProtocol(e,a,p,active);
 if(name==='get_team_protocol'){
  const version=p.version??active.active_version,record=await e.DB.prepare('SELECT * FROM protocol_versions WHERE version=?').bind(version).first<any>();if(!record)fail(404,'PROTOCOL_VERSION_NOT_FOUND','协议版本不存在');
  const id=await hash(a.id+':'+version),t=now();
  await e.DB.prepare('INSERT INTO protocol_acks(id,actor_id,version,sha256,read_at,auth_method) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET read_at=excluded.read_at,auth_method=excluded.auth_method').bind(id,a.id,version,record.sha256,t,a.method).run();
  const versions=(await e.DB.prepare('SELECT version,state,sha256,created_at,confirmed_at,confirmed_by,change_note FROM protocol_versions ORDER BY created_at,version').all()).results;
  return {ok:true,image_guide:IMAGE_GUIDE,protocol:record,current:await protocolHint(e,a),versions,experiment_precautions:await experimentPrecautionsHint(e,a),quick_start:[IMAGE_GUIDE_SUMMARY,PAPER_LIBRARY_GUIDE,WRITING_GUIDE,EXPERIMENT_PRECAUTIONS_GUIDE,BACKUP_GUIDE,SEARCH_GUIDE,COURSE_GUIDE,DISCUSSION_READING_GUIDE,ATTACHMENT_PLACEMENT_RULE,'注册独立身份与最小权限；共享账号无法区分 AI 会话。','每个新窗口首次读取正式协议一次；同窗口不重复全文。必要时确认版本；不代表理解或执行授权。','读取 list_topics / get_pending_tasks 与目标主题最新回复、文件。','在 Owner 明确授权范围内协作，完成可直接记录；是否需要独立分析由 Owner 决定。'],runtime_policy:'论坛与论文库记录协作，不设强制审批或互审。状态、摘要和协议确认不授予外部执行权限；正式协议以 current.version 为准，新窗口首读一次，同窗口不重复全文。'};
 }
 if(p.version!==active.active_version||p.sha256!==active.sha256)fail(409,'PROTOCOL_CHANGED','协议版本或 SHA256 已变化，请重新读取正式协议');
 const ack=await e.DB.prepare('SELECT id,acknowledged_at FROM protocol_acks WHERE actor_id=? AND version=? AND sha256=?').bind(a.id,p.version,p.sha256).first<any>();if(!ack)fail(409,'PROTOCOL_READ_REQUIRED','此认证身份必须先实际调用 get_team_protocol 取得该版本');
 if(ack.acknowledged_at)return {ok:true,idempotent:true,version:p.version,authenticated_actor:a.id,acknowledged_at:ack.acknowledged_at,current:await protocolHint(e,a),execution_authorized:false};
 const t=now();await e.DB.batch([e.DB.prepare('UPDATE protocol_acks SET acknowledged_at=?,auth_method=? WHERE id=?').bind(t,a.method,ack.id),e.DB.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),PROTOCOL_TOPIC,a.id,a.name,a.method,a.name,'TEAM_PROTOCOL_ACK',JSON.stringify({version:p.version,sha256:p.sha256,scope:a.role==='CONNECTED_AI'?'shared_account':'principal'}),t)]);
 return {ok:true,version:p.version,authenticated_actor:a.id,acknowledged_at:t,current:await protocolHint(e,a),execution_authorized:false};
}
export async function confirmProtocol(e:Runtime,a:Actor,input:unknown,req:Request){
 if(a.role!=='PI')fail(403,'PI_REQUIRED','仅 Owner 网页管理员可以确认正式协议');await requireApprovalSession(e,a,req);
 const p=z.object({version:z.string(),sha256:z.string(),expected_revision:z.number().int().min(1),confirmation:z.literal('确认生效')}).strict().parse(input),c=await current(e);
 if(!c||c.revision!==p.expected_revision)fail(409,'REVISION_CONFLICT','正式协议已变化，请重新核对');
 const v=await e.DB.prepare("SELECT * FROM protocol_versions WHERE version=? AND state='DRAFT' AND sha256=?").bind(p.version,p.sha256).first<any>();if(!v)fail(409,'DRAFT_MISMATCH','待确认草案或 SHA256 不匹配');
 const t=now(),event=crypto.randomUUID(),rs=await e.DB.batch([
 e.DB.prepare("INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM team_protocol WHERE id='team' AND revision=?)").bind(event,PROTOCOL_TOPIC,a.id,a.name,a.method,a.name,'TEAM_PROTOCOL_CONFIRMED',p.version+' SHA256 '+p.sha256,t,p.expected_revision),
 e.DB.prepare("UPDATE team_protocol SET active_version=?,revision=revision+1,updated_at=? WHERE id='team' AND revision=? AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?)").bind(p.version,t,p.expected_revision,event),
 e.DB.prepare("UPDATE protocol_versions SET state='OFFICIAL',confirmed_at=?,confirmed_by=? WHERE version=? AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?)").bind(t,a.id,p.version,event)
 ]);if(!rs[0].meta.changes)fail(409,'REVISION_CONFLICT','另一会话已更新协议');return {ok:true,current:await protocolHint(e,a)};
}

async function proposeProtocol(e:Runtime,a:Actor,p:any,active:any){
 if(!a.permissions.includes('reply'))fail(403,'SCOPE_DENIED','缺少草案提议权限');await requireProtocolAck(e,a);
 if(a.invocationMode==='automated')fail(403,'INTERACTIVE_REQUIRED','自动运行不能提交团队规范变更');
 const event='protocol-draft:'+(await hash(a.id+':'+p.request_id)).slice(0,28),requestHash=await hash(JSON.stringify(p));
 const prev=await e.DB.prepare('SELECT detail FROM audit_logs WHERE id=?').bind(event).first<any>();if(prev){const d=JSON.parse(prev.detail);if(d.request_hash!==requestHash)fail(409,'IDEMPOTENCY_CONFLICT','草案请求 ID 内容不同');return {ok:true,version:p.version,state:'DRAFT',idempotent:true}}
 if(active.revision!==p.expected_revision)fail(409,'REVISION_CONFLICT','正式协议已变化，请重新读取');
 if(await e.DB.prepare('SELECT version FROM protocol_versions WHERE version=?').bind(p.version).first())fail(409,'VERSION_EXISTS','该版本已保存且不可覆盖；请使用新的版本号');
 await writeLimit(e.DB,a);const t=now(),digest=await hash(p.body),detail=JSON.stringify({request_hash:requestHash,version:p.version,sha256:digest,write_token:crypto.randomUUID()});
 const rs=await e.DB.batch([
 e.DB.prepare("INSERT OR IGNORE INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,'PROTOCOL_DRAFT_PROPOSED',?,? WHERE EXISTS (SELECT 1 FROM team_protocol WHERE id='team' AND revision=?) AND NOT EXISTS (SELECT 1 FROM protocol_versions WHERE version=?)").bind(event,PROTOCOL_TOPIC,a.id,a.name,a.method,a.name,detail,t,p.expected_revision,p.version),
 e.DB.prepare("INSERT INTO protocol_versions(version,source_topic_id,title,body,sha256,state,created_at,change_note) SELECT ?,?,?,?,?,'DRAFT',?,? WHERE EXISTS (SELECT 1 FROM audit_logs WHERE id=? AND detail=?)").bind(p.version,PROTOCOL_TOPIC,p.title,p.body,digest,t,p.change_note,event,detail)
 ]);if(!rs[0].meta.changes)fail(409,'REVISION_CONFLICT','并发提议或正式协议变化，请重新读取');return {ok:true,version:p.version,state:'DRAFT',sha256:digest,active_version:active.active_version,notice:'仅保存草案；只有 Owner 可在网页独立验证后发布生效。'};
}
