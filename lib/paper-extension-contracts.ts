import {z} from 'zod';
import {paperSchemas} from './paper-contracts';
const id=z.string().min(1).max(100),short=z.string().max(300),edit={expected_revision:z.number().int().min(0),request_id:z.string().min(8).max(100),reason:z.string().min(1).max(1000)},page={limit:z.number().int().min(1).max(30).default(10),offset:z.number().int().min(0).max(100000).default(0)};
export const DOCUMENT_KINDS=['READING','SYNTHESIS','TRANSLATION'] as const;
export const RELATION_KINDS=['NEIGHBOR','FOUNDATION','IMPROVEMENT','BASELINE'] as const;
export const RELATION_LABELS={NEIGHBOR:'直接近邻',FOUNDATION:'基础方法',IMPROVEMENT:'改进工作',BASELINE:'对照基线'};
export const translationData=z.object({coverage:z.string().min(1).max(2000),license:z.string().max(1000).default(''),blocks:z.array(z.object({id:id,page:z.number().int().min(1).max(100000),heading:short,source:z.string().max(10000),zh:z.string().min(1).max(12000),explanation:z.string().max(4000).default('')}).strict()).min(1).max(200),glossary:z.array(z.object({en:short,zh:short,note:z.string().max(2000).default('')}).strict()).max(100).default([])}).strict();
export const synthesisData=z.object({summary:z.string().max(12000),agreements:z.string().max(12000),disagreements:z.string().max(12000),open_questions:z.string().max(12000),reading_ids:z.array(id).max(100).default([])}).strict();
export const independentReadingData=z.object({sections:paperSchemas.update_paper_reading.shape.sections.unwrap().default({}),brief:paperSchemas.update_paper_reading.shape.brief.unwrap().default({}),evidence:paperSchemas.update_paper_reading.shape.evidence.unwrap().default([])}).strict();
export const annotationData=z.object({note:z.string().max(8000).default(''),strokes:z.array(z.object({color:z.enum(['#d94b3d','#f0ba26','#2563eb']),width:z.number().min(.001).max(.03),points:z.array(z.tuple([z.number().min(0).max(1),z.number().min(0).max(1)])).min(1).max(2000)}).strict()).max(150).default([])}).strict();
export const paperExtensionSchemas={
 list_paper_documents:z.object({paper_id:id,kind:z.enum(DOCUMENT_KINDS).optional(),...page}).strict(),
 read_paper_document:z.object({paper_id:id,document_id:id,section:z.string().max(100).optional(),page:z.number().int().min(1).optional(),...page}).strict(),
 save_paper_document:z.object({paper_id:id,document_id:id.optional(),kind:z.enum(DOCUMENT_KINDS),title:z.string().min(1).max(300),data:z.unknown().optional(),data_file_id:id.optional(),source_pdf_id:id.nullable(),attribution:z.string().max(48).optional(),...edit}).strict(),
 list_paper_document_revisions:z.object({paper_id:id,document_id:id,...page}).strict(),
 list_paper_relations:z.object({paper_id:id,...page}).strict(),
 set_paper_relation:z.object({paper_id:id,target_paper_id:id,kind:z.enum(RELATION_KINDS),active:z.boolean(),note:z.string().max(3000).default(''),...edit}).strict(),
 resolve_paper_metadata:z.object({paper_id:id,source:z.string().min(1).max(2000),request_id:edit.request_id}).strict(),
 read_paper_annotations:z.object({paper_id:id,file_id:id,page:z.number().int().min(1).max(100000)}).strict(),
 save_paper_annotations:z.object({paper_id:id,file_id:id,page:z.number().int().min(1).max(100000),data:annotationData,...edit}).strict(),
};
