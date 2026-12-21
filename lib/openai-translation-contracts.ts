import {FILE_MAX_BYTES} from './file-transfer-capabilities';
import {z} from 'zod';
export const OA_LEGACY_PROMPT='faithful-paragraph-2026-11-01-v1';
export const OA_PROMPT='faithful-paragraph-2026-11-01-v3';
export const OA_PRICES={checked_on:'2026-11-01',source:'https://developers.openai.com/api/docs/pricing',models:{'gpt-6-luna':{input:.1,output:.5,cached:.01,write:.125},'gpt-6.1-terra':{input:1,output:5,cached:.05,write:1.25},'gpt-6.1-sol':{input:2,output:10,cached:.1,write:2.5}}};
// Whole-paper Batch jobs share the existing bounded 1,200-segment pipeline.
export const OA_AUTO_SEGMENTS=1200;
// Immediate tasks extract one page and send one paragraph at a time. A whole
// multi-paper task must not inherit the old 400-paragraph UI preparation cap.
export const OA_LIMITS={pdf_bytes:FILE_MAX_BYTES,pages:200,papers:20,segments:8000,immediate_characters:4000000,batch_segments:1200,characters:400000,input_file_bytes:8*1024*1024,result_file_bytes:24*1024*1024,output_tokens:8192,retention_days:30};
const id=z.string().min(1).max(100),request=z.string().min(8).max(100),model=z.enum(['gpt-6-luna','gpt-6.1-terra','gpt-6.1-sol']);
export const oaSchemas={
 openai_translation_source_info:z.object({paper_id:id,file_id:id.optional(),include_pages:z.boolean().default(false)}).strict(),
 openai_translation_config:z.object({}).strict(),
 save_openai_translation_config:z.object({expected_revision:z.number().int().min(0),enabled:z.boolean(),global_budget_usd:z.number().min(0).max(1000000).nullable().optional().describe('Deprecated; accepted for compatibility but not enforced. Use each task budget and enabled switch.'),max_active_batches:z.number().int().min(1).max(10),api_key:z.string().trim().min(10).max(512).regex(/^[\x21-\x7e]+$/).optional(),clear_key:z.boolean().default(false)}).strict(),
 openai_translation_create:z.object({request_id:request,mode:z.enum(['IMMEDIATE','BATCH']),model:model.default('gpt-6-luna'),glossary:z.array(z.object({en:z.string().min(1).max(120),zh:z.string().min(1).max(120)}).strict()).max(100).default([]),selections:z.array(z.object({paper_id:id,file_id:id,sha256:z.string().regex(/^[a-f0-9]{64}$/),from:z.number().int().min(1).max(200),to:z.number().int().min(1).max(200),block_ids:z.array(z.string().max(80)).max(80).optional(),selection_text:z.string().trim().min(1).max(4000).optional()}).strict().refine(s=>s.to>=s.from)).min(1).max(20),retry_run_id:id.optional()}).strict(),
 openai_translation_prepare:z.object({run_id:id}).strict(),
 openai_translation_quote:z.object({run_id:id}).strict(),
 openai_translation_confirm:z.object({run_id:id,quote_hash:z.string().length(64),budget_usd:z.number().positive().max(1000000),consent:z.literal(true)}).strict(),
 openai_translation_resume:z.object({run_id:id}).strict(),
 openai_translation_pause:z.object({run_id:id}).strict(),
 openai_translation_advance:z.object({run_id:id}).strict(),
 openai_translation_read:z.object({run_id:id,offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(50).default(20)}).strict(),
 openai_translation_list:z.object({paper_id:id.optional(),offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(50).default(20)}).strict(),
 openai_translation_cancel:z.object({run_id:id}).strict(),
 openai_translation_retry:z.object({run_id:id,request_id:request}).strict(),
 openai_translation_upgrade_context:z.object({run_id:id}).strict(),
 openai_translation_recheck_result:z.object({run_id:id,unit_id:id}).strict(),
};
export const OA_NOTICE='即时翻译把所选原文、局部及相邻页上下文与术语发送给 OpenAI；Batch 还会上传批输入文件，通常为标准费用一半，异步最长24小时，可能部分失败、过期或取消。取消不是立即停止，已执行请求仍可能计费。每次重试需重新估费确认。结构与数字检查不等于科学准确性核验。';
