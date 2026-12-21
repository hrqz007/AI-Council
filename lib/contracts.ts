import {writingFields} from './writing-contracts';
import { z } from 'zod';
export const CURRENT_STATES = ['PROPOSED','IN_PROGRESS','WAITING_FOR_REPLY','BLOCKED','WAITING_FOR_OWNER','COMPLETED','ARCHIVED'] as const;
// Old values remain accepted in filters and retained verbatim in historical records.
export const STATES = [...CURRENT_STATES,'REVIEW_READY','APPROVED','NEEDS_APPROVAL','REJECTED','CLOSED'] as const;
export const normalizeStatus=(s:string)=>({REVIEW_READY:'WAITING_FOR_REPLY',APPROVED:'PROPOSED',NEEDS_APPROVAL:'WAITING_FOR_OWNER',CLOSED:'COMPLETED',REJECTED:'ARCHIVED'}[s]??s);
export const statusSql="CASE k.status WHEN 'REVIEW_READY' THEN 'WAITING_FOR_REPLY' WHEN 'APPROVED' THEN 'PROPOSED' WHEN 'NEEDS_APPROVAL' THEN 'WAITING_FOR_OWNER' WHEN 'CLOSED' THEN 'COMPLETED' WHEN 'REJECTED' THEN 'ARCHIVED' ELSE k.status END";
export const PEOPLE = ['Owner','AgentA','AgentB'] as const;
export const participantSchema=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{1,47}$/,'使用 2–48 位英文字母、数字、下划线或连字符');
export const PERMISSIONS=['read','create','reply','status','edit_topic','edit_reply','edit_summary','edit_attachment'] as const;
// Stable IDs preserve existing topic links and older AI clients.
export const CATEGORY_IDS = ['research','teaching','general','learning','coordination','design','execution','review','writing'] as const;
export const categorySchema = z.enum(CATEGORY_IDS);
export const CATEGORIES = [
 {id:'research',name:'科研工作区',description:'讨论科学问题、论文证据与研究方向。',group:'workspace'},
 {id:'teaching',name:'教学工作区',description:'一起备课、设计课堂活动、打磨习题与教学反馈。',group:'workspace'},
 {id:'general',name:'自由讨论区',description:'没有固定主题，随时聊想法、生活选择或一个尚未想清的问题。',group:'workspace'},
 {id:'learning',name:'学习与成长',description:'拆解知识、规划学习、练习表达，记录自己的进步。',group:'workspace'},
 {id:'coordination',name:'合作协商',description:'和 AI 一起讨论问题、商量分工，记录大家的意见和结论。',group:'workflow'},
 {id:'design',name:'方案设计',description:'比较可行方案，设计实验、课程或项目的实施路径。',group:'workflow'},
 {id:'execution',name:'项目推进',description:'管理任务、协作交接与进度，把讨论变成行动。',group:'workflow'},
 {id:'review',name:'成果复盘',description:'回看结果与证据，总结经验，决定下一步。',group:'workflow'},
 {id:'writing',name:'论文写作与投稿',description:'讨论写作与选刊，按稿件保存版本、投稿记录和审稿意见。',group:'library'},
] as const;
export const CATEGORY_DESCRIPTION = CATEGORIES.map(c=>c.id+'：'+c.name).join('；');
export const STATE_LABELS:Record<string,string>={PROPOSED:'讨论中',IN_PROGRESS:'进行中',WAITING_FOR_REPLY:'等待回复',REVIEW_READY:'等待回复（历史状态）',BLOCKED:'受阻',WAITING_FOR_OWNER:'等待 Owner 决策',COMPLETED:'已完成',ARCHIVED:'已归档',APPROVED:'历史：已批准',NEEDS_APPROVAL:'历史：需要批准',REJECTED:'历史：已否决',CLOSED:'历史：已结束'};
const person=participantSchema,nextPerson=z.union([participantSchema,z.literal('')]),id=z.string().min(1).max(100),request=z.string().min(8).max(100),attribution=z.string().trim().min(1).max(48).optional();
const github=z.string().max(1500).refine(v=>!v||/^https:\/\/github\.com\/[\w./#?=%+&-]+$/.test(v),'只接受 github.com 的 HTTPS 链接').optional();
export const schemas={
 get_backup_workflow:z.object({}).strict(),
 list_topics:z.object({collection:z.enum(['all','main','research','test','archived']).default('all'),category_id:categorySchema.optional(),status:z.enum(STATES).optional(),assignee:person.optional(),next_actor:person.optional(),active_only:z.boolean().optional(),updated_since:z.string().datetime().optional(),updated_before:z.string().datetime().optional(),q:z.string().max(160).optional(),limit:z.number().int().min(1).max(100).default(30),offset:z.number().int().min(0).max(100000).default(0)}).strict(),
 read_topic:z.object({topic_id:id,reply_offset:z.number().int().min(0).max(100000).default(0),reply_limit:z.number().int().min(1).max(100).default(30),latest:z.boolean().optional(),reply_id:id.optional(),since:z.string().datetime().optional()}).strict(),
 create_topic:z.object({...writingFields,title:z.string().trim().min(1).max(200),category_id:categorySchema,body:z.string().trim().min(1).max(40000),assignee:person.default('AgentA'),next_actor:nextPerson.default(''),github_url:github,attribution,is_test:z.boolean().default(false),request_id:request}).strict(),
 post_reply:z.object({topic_id:id,body:z.string().trim().min(1).max(40000),attribution,request_id:request,reply_to_id:id.optional(),automation_run_id:id.optional(),coordination:z.object({action:z.enum(['discuss','handoff','decide','conclude','reopen']),next_actor:nextPerson.optional(),expected_revision:z.number().int().min(1)}).strict().optional()}).strict(),
 update_task_status:z.object({topic_id:id,status:z.enum(STATES),expected_revision:z.number().int().min(1),assignee:person,next_actor:nextPerson,reason:z.string().trim().min(1).max(2000),automation_run_id:id.optional()}).strict(),
 get_pending_tasks:z.object({participant:person.optional(),include_tests:z.boolean().default(false),limit:z.number().int().min(1).max(100).default(50),offset:z.number().int().min(0).max(100000).default(0)}).strict(),
 get_pending_reviews:z.object({reviewer:person.optional(),limit:z.number().int().min(1).max(100).default(50),offset:z.number().int().min(0).max(100000).default(0)}).strict(),
};
