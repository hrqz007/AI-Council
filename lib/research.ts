import {summaryCoverage} from './discussion-updates';
import {normalizeStatus} from './contracts';
import {requireProtocolAck,PROTOCOL_TOPIC} from './protocol';
import {z} from 'zod';
export {summaryFields} from './summary-contracts';
import {audit,fail,getTopic,hash,now,requireApprovalSession,writeLimit,type Actor,type Runtime} from './forum';

const content=z.object({research_question:z.string().max(4000),confirmed_facts:z.string().max(4000),open_questions:z.string().max(4000),rejected_explanations:z.string().max(4000),latest_decision:z.string().max(4000),next_steps:z.string().max(4000),key_files:z.string().max(4000),final_decision:z.string().max(4000).optional()}).strict();
export const researchSchemas={
 read_summary:z.object({topic_id:z.string(),limit:z.number().int().min(1).max(30).default(10),offset:z.number().int().min(0).max(100000).default(0)}).strict(),
 propose_summary:z.object({topic_id:z.string(),base_revision:z.number().int().min(0),content,request_id:z.string().min(8).max(100)}).strict(),
};
export async function researchTool(e:Runtime,a:Actor,name:string,input:unknown){const p=(researchSchemas as any)[name].parse(input??{});if(name==='propose_summary')await requireProtocolAck(e,a);await getTopic(e.DB,a,p.topic_id);if(name==='propose_summary'&&p.topic_id===PROTOCOL_TOPIC)fail(403,'PROTOCOL_PROTECTED','请使用正式协议草案工具');if(!a.permissions.includes(name==='propose_summary'?'reply':'read'))fail(403,'SCOPE_DENIED','凭据权限不足');
 const current=await e.DB.prepare('SELECT * FROM topic_summaries WHERE topic_id=?').bind(p.topic_id).first<any>();
 if(name==='read_summary'){const total=(await e.DB.prepare('SELECT COUNT(*) AS n FROM summary_versions WHERE topic_id=?').bind(p.topic_id).first<any>()).n;const history=(await e.DB.prepare('SELECT * FROM summary_versions WHERE topic_id=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').bind(p.topic_id,p.limit,p.offset).all<any>()).results;return {ok:true,coverage:await summaryCoverage(e,p.topic_id,current?.covered_event_seq??null),summary:current?{...current,content:JSON.parse(current.content)}:null,versions:history.map(v=>({...v,content:JSON.parse(v.content)})),total,next_offset:p.offset+p.limit<total?p.offset+p.limit:null,notice:'工作摘要可直接编辑；内容不自动成为科学事实。旧草稿、原始讨论及全部版本保留。'}}
 if(a.invocationMode==='automated')fail(403,'INTERACTIVE_REQUIRED','无人值守凭据不能修改研究摘要，请人工发起审查');
 const id='summary_'+(await hash(a.id+':'+p.request_id)).slice(0,28),body=JSON.stringify(p.content);const old=await e.DB.prepare('SELECT * FROM summary_versions WHERE id=?').bind(id).first<any>();if(old){if(old.content!==body||old.base_revision!==p.base_revision||old.topic_id!==p.topic_id)fail(409,'IDEMPOTENCY_CONFLICT','摘要请求 ID 内容不一致');return {ok:true,draft_id:id,idempotent:true}}
 if((current?.revision??0)!==p.base_revision)fail(409,'REVISION_CONFLICT','摘要已更新，请重新读取后提交草稿');await writeLimit(e.DB,a);
 await e.DB.prepare("INSERT OR IGNORE INTO summary_versions(id,topic_id,base_revision,content,author_id,author_name,created_at) VALUES (?,?,?,?,?,?,?)").bind(id,p.topic_id,p.base_revision,body,a.id,a.name,now()).run();await audit(e.DB,a,'SUMMARY_PROPOSED',id,p.topic_id);return {ok:true,draft_id:id,state:'DRAFT'};
}
export async function acceptSummary(e:Runtime,a:Actor,input:unknown,req:Request){if(a.role!=='PI')fail(403,'PI_REQUIRED','通过 Owner 网页保存工作摘要');const p=z.object({draft_id:z.string(),expected_revision:z.number().int().min(0)}).strict().parse(input);const draft=await e.DB.prepare('SELECT * FROM summary_versions WHERE id=?').bind(p.draft_id).first<any>();if(!draft)fail(404,'DRAFT_NOT_FOUND','摘要草稿不存在');await getTopic(e.DB,a,draft.topic_id);if(draft.state==='ACCEPTED')return {ok:true,revision:draft.accepted_revision,idempotent:true};if(draft.base_revision!==p.expected_revision)fail(409,'REVISION_CONFLICT','草稿基于其他摘要版本');const rev=p.expected_revision+1,t=now();
 const rs=await e.DB.batch([
 e.DB.prepare('INSERT INTO topic_summaries(topic_id,revision,content,updated_by,updated_at,source_version_id) SELECT ?,?,?,?,?,? WHERE ?=0 OR EXISTS (SELECT 1 FROM topic_summaries WHERE topic_id=? AND revision=?) ON CONFLICT(topic_id) DO UPDATE SET revision=excluded.revision,content=excluded.content,updated_by=excluded.updated_by,updated_at=excluded.updated_at,source_version_id=excluded.source_version_id,covered_event_seq=NULL WHERE topic_summaries.revision=?').bind(draft.topic_id,rev,draft.content,a.id,t,draft.id,p.expected_revision,draft.topic_id,p.expected_revision,p.expected_revision),
 e.DB.prepare("UPDATE summary_versions SET state='ACCEPTED',accepted_revision=? WHERE id=? AND state='DRAFT' AND EXISTS (SELECT 1 FROM topic_summaries WHERE topic_id=? AND revision=? AND source_version_id=?)").bind(rev,draft.id,draft.topic_id,rev,draft.id),
 e.DB.prepare('UPDATE topics SET updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM topic_summaries WHERE topic_id=? AND revision=? AND source_version_id=?)').bind(t,draft.topic_id,draft.topic_id,rev,draft.id)
 ]);if(!rs[0].meta.changes)fail(409,'REVISION_CONFLICT','摘要已被更新，请重新核对草稿');await audit(e.DB,a,'SUMMARY_ACCEPTED',draft.id+' / revision '+rev,draft.topic_id);return {ok:true,revision:rev};
}
export async function dashboard(e:Runtime,a:Actor){const rows=await e.DB.prepare("SELECT k.status,COUNT(*) AS n FROM tasks k JOIN topics t ON t.id=k.topic_id WHERE t.deleted_at IS NULL AND t.id!=?"+(a.testOnly?' AND t.is_test=1':' AND t.is_test=0')+' GROUP BY k.status').bind(PROTOCOL_TOPIC).all<{status:string;n:number}>();const counts:Record<string,number>={};for(const r of rows.results){const s=normalizeStatus(r.status);counts[s]=(counts[s]??0)+r.n}return {ok:true,counts}}
