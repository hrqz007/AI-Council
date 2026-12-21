import {z} from 'zod';
export const FAILURE_INDEX_TOPIC='topic_council_index';
export const FAILURE_TYPES={HYPOTHESIS:'科研假设',NOVELTY:'选题创新性',DATA_GOLD:'数据与 Gold',DESIGN:'实验设计',MEASUREMENT:'测量与评分',MODEL_BEHAVIOR:'模型行为',AGENT_FRAMEWORK:'Agent 框架',API_PROTOCOL:'API 协议',ENVIRONMENT:'工程环境',RESOURCES:'资源与成本'} as const;
export const FAILURE_OUTCOMES={STOPPED:'方案终止',NEEDS_FIX:'需要修复',RESOLVED:'已解决',TO_VERIFY:'待验证',WORTH_EXPLORING:'值得继续研究'} as const;
export const FAILURE_SECTIONS={objective:'原始研究目标与事前预测',design:'实验设计与过程',results:'实际结果与未完成部分',causes:'直接原因与深层原因',debate:'已核实事实、解释与争议',lessons:'经验教训与解决方法',reusable:'可复用成果',decision:'最终决定与适用范围'} as const;
export const REFERENCE_TYPES={task:'科研任务',topic:'原主题',reply:'具体回复',summary:'工作摘要',paper:'论文',attachment:'附件'} as const;
const id=z.string().min(1).max(100),text=(n:number)=>z.string().max(n),keys=<T extends object>(o:T)=>Object.keys(o) as [keyof T & string,...(keyof T & string)[]];
export const failureData=z.object({project_code:z.string().trim().max(30).default(''),owner:text(40).default(''),occurred_on:z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/).default(''),stage:text(150).default(''),technologies:z.array(text(80)).max(20).default([]),failure_types:z.array(z.enum(keys(FAILURE_TYPES))).max(10).default([]),outcome:z.enum(keys(FAILURE_OUTCOMES)).default('TO_VERIFY'),main_cause:text(1200).default(''),lesson:text(1200).default(''),sections:z.object(Object.fromEntries(Object.keys(FAILURE_SECTIONS).map(k=>[k,text(12000).optional()]))).strict().default({})}).strict();
export const failureReference=z.object({kind:z.enum(keys(REFERENCE_TYPES)),target_id:id,label:text(300).default('')}).strict();
const paging={limit:z.number().int().min(1).max(30).default(20),offset:z.number().int().min(0).max(100000).default(0)};
export const failureSchemas={
 list_failure_cases:z.object({include_usage_guide:z.boolean().default(false),q:text(200).optional(),project_code:text(30).optional(),failure_type:z.enum(keys(FAILURE_TYPES)).optional(),outcome:z.enum(keys(FAILURE_OUTCOMES)).optional(),technology:text(80).optional(),owner:text(40).optional(),task_id:id.optional(),paper_id:id.optional(),collection:z.enum(['research','test','all']).default('research'),...paging}).strict(),
 read_failure_case:z.object({case_id:id,source_kind:z.enum(keys(REFERENCE_TYPES)).optional(),source_id:id.optional(),source_offset:z.number().int().min(0).max(100000).default(0),source_limit:z.number().int().min(1).max(16000).default(8000)}).strict(),
 save_failure_case:z.object({case_id:id.optional(),title:z.string().trim().min(1).max(200),data:failureData,references:z.array(failureReference).max(40).default([]),is_test:z.boolean().optional(),attribution:text(60).optional(),expected_revision:z.number().int().min(0),request_id:z.string().min(8).max(100),reason:z.string().trim().min(1).max(1000)}).strict(),
 list_failure_revisions:z.object({case_id:id,...paging}).strict()
};
