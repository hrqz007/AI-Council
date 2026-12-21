import {FILE_MAX_BYTES} from './file-transfer-capabilities';
import {z} from 'zod';

export const TRANSLATION_MODEL='deepseek-flash';
export const TRANSLATION_PROMPT_VERSION='en-zh-1';
export const TRANSLATION_LIMITS={pdf_bytes:FILE_MAX_BYTES,pages:200,chunks:1200,characters:400000,chunk_characters:3500,output_tokens:8192};
export const TRANSLATION_PRICING={input_per_million_usd:0.3,output_per_million_usd:1.2,checked_on:'2026-10-13',source:'https://api-docs.deepseek.com/quick_start/pricing/'};
export type SourceChunk={ordinal:number;page:number;source:string};
export function splitTranslationPage(text:string,page:number,start:number):SourceChunk[]{
 const chunks:SourceChunk[]=[];let rest=text.replace(/\u0000/g,'').trim();
 while(rest){let end=Math.min(rest.length,TRANSLATION_LIMITS.chunk_characters);if(end<rest.length){const head=rest.slice(0,end),boundary=Math.max(head.lastIndexOf('\n'),head.lastIndexOf('. '),head.lastIndexOf('; '));if(boundary>end*.55)end=boundary+1;if(/[\uD800-\uDBFF]/.test(rest[end-1]))end--;}
  chunks.push({ordinal:start+chunks.length,page,source:rest.slice(0,end).trim()});rest=rest.slice(end).trim();
 }return chunks;
}
const id=z.string().min(1).max(100),sha=z.string().regex(/^[a-f0-9]{64}$/),ordinal=z.number().int().min(0).max(TRANSLATION_LIMITS.chunks-1);
export const translationLayout=z.object({page:z.number().int().min(1).max(200),width:z.number().int().min(1).max(10000),height:z.number().int().min(1).max(10000),scale:z.number().positive().max(8),alignment:z.literal('agent-paragraph-v1').optional(),regions:z.array(z.object({x:z.number().int().min(0),y:z.number().int().min(0),width:z.number().int().positive(),height:z.number().int().positive(),ordinals:z.array(ordinal).max(20)}).strict()).min(1).max(100)}).strict().superRefine((p,c)=>{
 const area=p.width*p.height;if(area>3100000)c.addIssue({code:'custom',message:'布局像素超限'});
 let total=0;const ids=new Set<number>();for(let i=0;i<p.regions.length;i++){const r=p.regions[i];total+=r.width*r.height;if(r.x+r.width>p.width||r.y+r.height>p.height)c.addIssue({code:'custom',message:'区域越界'});for(const id of r.ordinals){if(ids.has(id))c.addIssue({code:'custom',message:'重复译段'});ids.add(id)}for(const b of p.regions.slice(0,i))if(r.x<b.x+b.width&&r.x+r.width>b.x&&r.y<b.y+b.height&&r.y+r.height>b.y)c.addIssue({code:'custom',message:'区域重叠'})}
 if(total!==area)c.addIssue({code:'custom',message:'区域未完整覆盖原页'});
});
export const sourceChunk=z.object({ordinal,page:z.number().int().min(1).max(TRANSLATION_LIMITS.pages),source:z.string().trim().min(1).max(TRANSLATION_LIMITS.chunk_characters)}).strict();
export const translationSchemas={
 translation_config:z.object({}).strict(),
 save_translation_config:z.object({provider:z.enum(['deepseek','qwen','siliconflow','custom']).optional(),base_url:z.string().trim().max(500).optional(),model:z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f]+$/).optional(),thinking_mode:z.enum(['none','deepseek','enable_thinking']).optional(),json_mode:z.boolean().optional(),token_parameter:z.enum(['max_tokens','max_completion_tokens']).optional(),input_per_million_usd:z.number().min(0).max(10000).nullable().optional(),output_per_million_usd:z.number().min(0).max(10000).nullable().optional(),api_key:z.string().trim().min(10).max(512).regex(/^[\x21-\x7e]+$/).optional(),clear_key:z.boolean().default(false),enabled:z.boolean(),max_paper_usd:z.number().min(0).max(10000),max_total_usd:z.number().min(0).max(10000),expected_revision:z.number().int().min(0)}).strict(),
 translation_list:z.object({paper_id:id}).strict(),
 translation_prepare:z.object({paper_id:id,file_id:id,sha256:sha,pages:z.number().int().min(1).max(TRANSLATION_LIMITS.pages),chunks:z.number().int().min(1).max(TRANSLATION_LIMITS.chunks),characters:z.number().int().min(1).max(TRANSLATION_LIMITS.characters),empty_pages:z.array(z.number().int().min(1).max(TRANSLATION_LIMITS.pages)).max(TRANSLATION_LIMITS.pages),manifest_sha256:sha,layout_version:z.enum(['legacy','paragraph-v2']).default('legacy'),layout_sha256:sha.optional()}).strict().refine(p=>p.layout_version!=='paragraph-v2'||!!p.layout_sha256,{message:'新版翻译需要布局清单哈希'}),
 translation_add_source:z.object({job_id:id,chunks:z.array(sourceChunk).min(1).max(8)}).strict(),
 translation_add_layout:z.object({job_id:id,layout:translationLayout}).strict(),
 translation_seal:z.object({job_id:id}).strict(),
 translation_read:z.object({job_id:id,page:z.number().int().min(1).max(TRANSLATION_LIMITS.pages).optional(),offset:z.number().int().min(0).max(10000).default(0),limit:z.number().int().min(1).max(100).default(5)}).strict(),
 translation_export:z.object({job_id:id,format:z.enum(['markdown','html','json']).default('markdown'),mode:z.enum(['bilingual','chinese','english']).default('bilingual')}).strict(),
 translation_step:z.object({job_id:id}).strict(),
 translation_retry:z.object({job_id:id,ordinal}).strict(),
};
