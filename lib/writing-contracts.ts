import {z} from 'zod';

export const WRITING_TAGS=['写作方法','范文拆解','贡献表达','图表排版','选刊选会','模拟审稿','返修回复','投稿经验'] as const;
export const STAGES=['构思与提纲','初稿撰写','内部审稿','修改定稿','已投稿','外部审稿','大修','小修','已返修','拒稿','转投准备','已录用','已发表','已撤稿'] as const;
export const JOURNAL_EVENTS=['已投稿','外部审稿','大修','小修','已返修','拒稿','已录用','已发表','已撤稿'] as const;
export const STATES_ISSUE=['待处理','修改中','已解决','不采纳'] as const;
export const SECTIONS=['versions','submissions','issues','reviews','decisions','history'] as const;
export const ACTION_NAMES={profile:'稿件资料',version:'保存版本',submission:'投稿进展',issue:'审稿意见',round:'发起独立评阅',report:'交回评阅',reveal:'结束评阅',decision:'Owner 决定'};
export const WRITING_GUIDE='论文写作与投稿用 category_id=writing。create_topic 加 writing_tag 创建研讨，或加 manuscript 对象创建稿件。list_writing 查询，read_manuscript 读最新 revision 和分栏，save_manuscript 追加记录。版本先上传至同帖再绑定。模拟评阅用 report，不在回复中泄露。不会外投、发信、唤醒 AI 或产生模型费用。';
const id=z.string().min(1).max(100),short=z.string().trim().min(1).max(64);
const note=(n=4000)=>z.string().trim().max(n).default('');
const required=(n=4000)=>z.string().trim().min(1).max(n);
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s,'请填写有效日期');
export const profileSchema=z.object({
 english_title:note(450),target:note(240),stage:z.enum(STAGES).default('构思与提纲'),
 project_ids:z.array(id).max(8).default([]),next_step:note(600),deadline:z.union([day,z.literal('')]).default('')
}).strict();
export type Profile=z.infer<typeof profileSchema>;
export const writingFields={writing_tag:z.enum(WRITING_TAGS).optional(),manuscript:profileSchema.optional()};
const files=z.array(id).max(12).default([]);
export const entrySchemas={
 profile:profileSchema,
 version:z.object({label:short,notes:required(),attachment_ids:z.array(id).min(1).max(12),stage:z.enum(STAGES).optional()}).strict(),
 submission:z.object({event:z.enum(JOURNAL_EVENTS),venue:required(240),date:day,version_id:id,submission_no:note(120),deadline:z.union([day,z.literal('')]).default(''),notes:note(),attachment_ids:files}).strict(),
 issue:z.object({issue_id:id.optional(),reviewer:required(90),comment:required(),version_id:id.optional(),submission_id:id.optional(),plan:note(2500),location:note(500),response:note(6000),resolved_version_id:id.optional(),status:z.enum(STATES_ISSUE).default('待处理')}).strict(),
 round:z.object({version_id:id,reviewers:z.array(short).min(2).max(4),focus:note(1200)}).strict(),
 report:z.object({round_id:id,body:required(8000)}).strict(),
 reveal:z.object({round_id:id}).strict(),
 decision:z.object({notes:required(),version_id:id.optional()}).strict()
};
const page={offset:z.number().int().min(0).max(100000).default(0),limit:z.number().int().min(1).max(20).default(10)};
export const writingSchemas={
 list_writing:z.object({...page,kind:z.enum(['manuscripts','discussions','all']).default('all'),collection:z.enum(['main','archived','test']).default('main'),q:note(160),tag:z.enum(WRITING_TAGS).optional(),stage:z.enum(STAGES).optional(),open_only:z.boolean().default(false)}).strict(),
 read_manuscript:z.object({...page,topic_id:id,section:z.enum(SECTIONS).default('versions'),open_only:z.boolean().default(false),issue_id:id.optional(),entry_id:id.optional(),as_of:z.number().int().min(1).optional()}).strict(),
 save_manuscript:z.object({topic_id:id,expected_revision:z.number().int().positive(),request_id:z.string().min(8).max(100),attribution:short.optional(),kind:z.enum(['profile','version','submission','issue','round','report','reveal','decision']),data:z.record(z.unknown())}).strict()
};
export function initialHead(p:Profile){
 return {profile:p,latest_version:null,version_count:0,issue_count:0,open_issues:0,submission_count:0,active_round:null};
}
export const isOpenIssue=(s:string)=>s==='待处理'||s==='修改中';
