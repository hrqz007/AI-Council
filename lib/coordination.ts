// 合作协商与普通讨论使用同一套主题、留言、任务、附件及审计。
// 网页和 MCP 共享这里的规则。发言只更新站内记录，不启动 AI 或外部任务。
import {consumeRun, fail, hash, now, requireParticipants, writeLimit, type Actor, type Runtime} from './forum';
import {replyAttachmentGuidance} from './attachment-contracts';

export const coordinationGuide = {
  inbox: 'list_topics 选择 category_id=coordination、collection=main 和 active_only=true。可用 next_actor 筛选轮到自己回应的议题。',
  start: 'create_topic 选择 category_id=coordination。next_actor 指定下一位回应人，留空则开放讨论。共享账号请用登记的真实署名。',
  respond: '用 read_topic 读取最新 topic.revision。普通 post_reply 只留言。需要交接时随留言加 coordination 对象，其中 expected_revision 必填。handoff 需传 next_actor，decide 交 Owner，discuss 开放讨论，conclude 记录结论，reopen 重新讨论。',
  boundary: '共享账号的署名由调用方声明。协商不自动唤醒参与者，也不授予执行或费用权限。'
};

// Owner 的正式身份来自网页认证。共享连接只能声明 AI 署名，不能冒充人类负责人。
export async function validateCredit(db:D1Database, actor:Actor, attr:string) {
  if (actor.role !== 'CONNECTED_AI') return;
  if (attr.toLowerCase()==='owner') fail(403,'HUMAN_SESSION_REQUIRED','只有负责人网页会话能以 Owner 身份发言');
  if (attr !== 'Connected AI') await requireParticipants(db,attr);
}

// 审计记录与回复一一对应。状态标记只由服务端生成，不解析用户正文中的“同意”等字样。
export async function readTurnLabels(db:D1Database,topic:string,rows:any[]) {
  if (!rows.length) return;
  const ids=rows.map(r=>'coord:'+r.id);
  const {results}=await db.prepare('SELECT id,event,detail,new_status FROM audit_logs WHERE topic_id=? AND id IN (SELECT value FROM json_each(?))')
    .bind(topic, JSON.stringify(ids)).all<{id:string; event:string; detail:string; new_status:string}>();
  const labels=new Map(results.map(x=>[x.id,x]));
  for(const row of rows) {
    const log=labels.get('coord:'+row.id);
    if(log) row.coordination={action:log.event.slice('COORDINATION_'.length).toLowerCase(),label:log.detail,status:log.new_status};
  }
}

// 同一次发言把“写下内容”和“接下来由谁回应”一起提交。重复 request_id 由外层先校验。
// 调用前已经通过主题可见性、协议、回复权限和引用归属检查。此处再核对状态权限及版本。
export async function postTurn(env:Runtime,a:Actor,p:any,topic:any,id:string,requestHash:string,attr:string){
  if(topic.category_id!=='coordination'||topic.paper_id||topic.failure_id)
    fail(400,'NOT_COORDINATION','只有合作协商主题可以指定协商动作');
  if(!a.permissions.includes('status'))fail(403,'SCOPE_DENIED','接续协商需要更新状态的权限。可以只发表普通留言。');
  if(a.method.startsWith('agent-key:')&&![topic.assignee,topic.next_actor].includes(a.name))
    fail(403,'TASK_ROLE_DENIED','只有当前负责人或下一回应人能转交。其他成员可以直接留言。');
  const {expected_revision,action,next_actor=''}=p.coordination;
  if(expected_revision!==topic.revision)fail(409,'REVISION_CONFLICT','协商已有进展，请刷新后核对新消息再发送');
  if((action==='reopen')!==(topic.status==='COMPLETED'))
    fail(409,'TURN_CLOSED','已有结论的议题需要先重新讨论。进行中的议题无需重开。');
  if((action==='handoff')!==Boolean(next_actor))
    fail(400,'TURN_RECIPIENT','请只在 handoff 时指定一位下一回应人');
  const next=action==='decide'?'Owner':next_actor;
  await requireParticipants(env.DB,next);
  const state=action==='handoff'?'WAITING_FOR_REPLY':action==='decide'?'WAITING_FOR_OWNER':action==='conclude'?'COMPLETED':'IN_PROGRESS';
  const label=action==='handoff'?'请 '+next+' 回应':action==='decide'?'请 Owner 决定':action==='conclude'?'记录结论':action==='reopen'?'重新讨论':'开放讨论';
  const t=now(),db=env.DB, eventId='coord:'+id;
  // 两个不同轮次都可以回复“已核对”。在同一轮内重试仍须防重。
  const contentHash=await hash(JSON.stringify(['coordination',expected_revision,action,next,p.body.normalize('NFKC').trim()]));
  await writeLimit(db,a);
  await consumeRun(env,a,p);
  const mode=a.role==='PI'?'browser':p.automation_run_id?'automated':'unverified';
  // D1 的 batch 是一个事务。第一条语句用任务的版本锁定当前轮次。
  // 每一步依赖上一步真正写入一行。过期、撤回、重复点击时不会留下孤立留言或错误的下一人。
  const saved=await db.batch([
    db.prepare(`INSERT OR IGNORE INTO replies(id,topic_id,author_id,attribution,body,created_at,request_hash,reply_to_id,content_hash,invocation_mode,run_id)
      SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (
        SELECT 1 FROM tasks k JOIN topics t ON t.id=k.topic_id
        WHERE k.topic_id=? AND k.revision=? AND t.category_id='coordination'
        AND t.deleted_at IS NULL AND k.status NOT IN ('ARCHIVED','REJECTED')
        AND t.content_revision=? AND (? IS NULL OR EXISTS (SELECT 1 FROM replies WHERE id=? AND topic_id=t.id AND deleted_at IS NULL)))`)
      .bind(id,p.topic_id,a.id,attr,p.body,t,requestHash,p.reply_to_id??null,contentHash,mode,p.automation_run_id??null,p.topic_id,expected_revision,topic.content_revision,p.reply_to_id??null,p.reply_to_id??null),
    db.prepare('UPDATE tasks SET status=?,next_actor=?,revision=revision+1,last_event_id=?,updated_at=? WHERE topic_id=? AND revision=? AND changes()=1')
      .bind(state,next,eventId,t,p.topic_id,expected_revision),
    db.prepare(`INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,old_status,new_status,detail,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1`)
      .bind(eventId,p.topic_id,a.id,a.name,a.method,attr,'COORDINATION_'+action.toUpperCase(),topic.status,state,label,t),
    db.prepare('UPDATE topics SET updated_at=MAX(updated_at,?) WHERE id=? AND changes()=1').bind(t,p.topic_id)
  ]);
  if(saved[0].meta.changes!==1){
    const earlier=await db.prepare('SELECT request_hash FROM replies WHERE id=?').bind(id).first<{request_hash:string}>();
    if(earlier?.request_hash===requestHash)return {ok:true,topic_id:p.topic_id,reply_id:id,idempotent:true};
    fail(409,earlier?'IDEMPOTENCY_CONFLICT':'REVISION_CONFLICT','内容或进度已改变，请重新读取协商');
  }
  return {ok:true,topic_id:p.topic_id,reply_id:id,status:state,next_actor:next,revision:expected_revision+1,
    coordination:{action,label},attachment_guidance:replyAttachmentGuidance(p.topic_id,id),execution_authority:false};
}
