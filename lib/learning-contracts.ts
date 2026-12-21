import {z} from 'zod';
export const learningKind=z.enum(['word','sentence','note']);
export const learningData=z.object({english:z.string().trim().min(1).max(4000),zh:z.string().max(12000).default(''),context:z.string().max(12000).default(''),context_zh:z.string().max(12000).default(''),ipa:z.string().max(500).default(''),ipa_source:z.string().max(300).default(''),note:z.string().max(6000).default(''),tags:z.string().max(500).default(''),paper_id:z.string().max(100).default(''),file_id:z.string().max(100).default(''),source_sha256:z.string().max(64).default(''),title:z.string().max(1000).default(''),page:z.number().int().min(1).max(100000).default(1),job_id:z.string().max(100).default('')}).strict();
const filters={kind:learningKind.optional(),q:z.string().max(200).default(''),due:z.boolean().default(false),deleted:z.boolean().default(false)};
export const learningSchemas={
 learning_list:z.object({...filters,offset:z.number().int().min(0).max(100000).default(0),limit:z.number().int().min(1).max(100).default(30)}).strict(),
 learning_save:z.object({kind:learningKind,data:learningData,id:z.string().max(100).optional(),revision:z.number().int().positive().optional()}).strict(),
 learning_archive:z.object({id:z.string().max(100),revision:z.number().int().positive(),deleted:z.boolean()}).strict(),
 learning_review:z.object({id:z.string().max(100),revision:z.number().int().positive(),grade:z.enum(['again','hard','good','easy'])}).strict(),
 learning_translate:z.object({text:z.string().trim().min(1).max(4000),paper_id:z.string().max(100).default(''),retry:z.boolean().default(false)}).strict(),
 learning_context_translate:z.object({id:z.string().max(100),revision:z.number().int().positive(),retry:z.boolean().default(false)}).strict(),
 learning_export:z.object({...filters,format:z.enum(['json','csv','anki','docx','xlsx'])}).strict(),
};
