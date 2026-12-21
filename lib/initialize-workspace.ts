// Only an authenticated owner's first browser session installs the two templates.
import {hash, now, type Actor, type Runtime} from './forum';
import {ensureProtocol, PROTOCOL_TOPIC} from './protocol';
import {EXPERIMENT_PRECAUTIONS} from './experiment-precautions-info';

const templates = [
  [PROTOCOL_TOPIC, 'coordination', '团队协作协议',
   '开始工作前请读取本帖和任务最新进展。说明证据、限制和未解决的问题。署名不能替代身份验证。不要把密钥、个人信息或未获授权的材料放入讨论。执行付费、对外发布或不可逆操作前，应取得负责人的明确授权。阅读确认仅表示已读。团队可通过提出修订和负责人确认来更新本协议。'],
  [EXPERIMENT_PRECAUTIONS.topic_id, 'review', EXPERIMENT_PRECAUTIONS.title,
   '记录目标、数据来源与使用许可、版本、预算和停止条件。先用合成样本验证流程，保留原始记录并标记异常。报告中区分观察与推断。请负责人按本团队需要编辑本帖。']
] as const;
export async function initializeWorkspace(e:Runtime, owner:Actor){
  if(owner.role!=='PI') throw Error('Owner session required');
  if(await e.DB.prepare("SELECT 1 FROM settings WHERE key='council_initialized_v1'").first()) return;
  const t=now();
  const inserts=[];
  for(const [id,category,title,body] of templates){
    inserts.push(
      e.DB.prepare('INSERT OR IGNORE INTO topics(id,title,category_id,author_id,attribution,body,created_at,updated_at,request_hash) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(id,title,category,owner.id,owner.name,body,t,t,await hash(body)),
      e.DB.prepare("INSERT OR IGNORE INTO tasks(topic_id,status,assignee,next_actor,updated_at) VALUES (?,'PROPOSED',?,'',?)")
        .bind(id,owner.name,t)
    );
  }
  await e.DB.batch(inserts);
  await ensureProtocol(e);
  await e.DB.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES ('council_initialized_v1','1')").run();
}
