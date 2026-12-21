import {z} from 'zod';
import {READING_STATES} from './paper-contracts';
export const LIBRARY_NOTICE='反映本库覆盖情况，未收录不代表领域无人研究。';
export const CARD_FIELDS={question:'研究问题',method:'核心机制',contribution:'具体贡献',model_settings:'模型及思考设置',task_evidence:'任务与关键证据',boundaries:'适用边界',unverified:'未核实项'};
export const INDEX_LABELS:Record<string,string>={UNKNOWN:'未知',EXTERNAL_PAPER:'外部论文',INTERNAL_REPORT:'内部综合报告',NEEDS_BACKFILL:'待补录',DRAFT:'整理中',CURATED:'短卡已整理',NOT_REVIEWED:'未科学复核',PARTIAL:'部分复核',REVIEWED:'已科学复核',CANDIDATE:'候选',ARCHIVED:'已归档',UNCLASSIFIED:'入库状态未分类'};
const id=z.string().min(1).max(100),nullable=z.string().trim().max(1000).nullable().default(null),collection=z.enum(['research','test']).default('research');
const page={limit:z.number().int().min(1).max(50).default(10),offset:z.number().int().min(0).max(1000000).default(0)};
const edit={expected_revision:z.number().int().min(0),request_id:z.string().min(8).max(100),reason:z.string().trim().min(1).max(1000)};
export const cardData=z.object({...Object.fromEntries(Object.keys(CARD_FIELDS).map(k=>[k,nullable])),record_kind:z.enum(['UNKNOWN','EXTERNAL_PAPER','INTERNAL_REPORT']).default('UNKNOWN'),curation_state:z.enum(['NEEDS_BACKFILL','DRAFT','CURATED']).default('NEEDS_BACKFILL'),entry_state:z.enum(['UNCLASSIFIED','CANDIDATE','ARCHIVED']).default('UNCLASSIFIED'),review_state:z.enum(['UNKNOWN','NOT_REVIEWED','PARTIAL','REVIEWED']).default('UNKNOWN'),review_note:nullable,provenance:nullable,paper_version:z.string().trim().max(200).nullable().default(null),source_pdf_id:id.nullable().default(null),route_ids:z.array(id).max(20).default([])}).strict();
export const overviewData=z.object({scope:nullable,major_route_ids:z.array(id).max(12).default([]),relationships:nullable,representative_paper_ids:z.array(id).max(12).default([]),gaps:nullable,maintenance_note:nullable}).strict();
export const routeData=z.object({title:z.string().trim().min(1).max(120),group:z.string().trim().max(120).nullable().default(null),description:nullable,related_route_ids:z.array(id).max(12).default([]),active:z.boolean().default(true),problem:nullable.optional(),aliases:z.array(z.string().trim().min(1).max(120)).max(20).optional(),boundaries:nullable.optional(),representative_paper_ids:z.array(id).max(6).optional()}).strict();
export const paperIndexSchemas={
 get_paper_library_guide:z.object({section:z.enum(['quickstart','overview','route','card','delivery','all']).default('quickstart')}).strict(),
 get_paper_library_overview:z.object({collection}).strict(),
 list_paper_routes:z.object({collection,q:z.string().max(200).default(''),group:z.string().max(120).optional(),include_archived:z.boolean().default(false),...page}).strict(),
 list_paper_cards:z.object({collection,q:z.string().max(200).default(''),route_id:id.optional(),record_kind:z.enum(['UNKNOWN','EXTERNAL_PAPER','INTERNAL_REPORT']).optional(),reading_state:z.enum(READING_STATES).optional(),review_state:z.enum(['UNKNOWN','NOT_REVIEWED','PARTIAL','REVIEWED']).optional(),needs_backfill:z.boolean().default(false),maintenance:z.enum(['ANY','UNCLASSIFIED','BACKFILL','SOURCE_CHANGED','ADDED','UPDATED']).optional(),...page}).strict(),
 read_paper_card:z.object({paper_id:id}).strict(),
 save_paper_card:z.object({paper_id:id,expected_paper_revision:z.number().int().min(1),data:cardData,...edit}).strict(),
 save_paper_library_overview:z.object({collection,data:overviewData,confirm_synthesis_review:z.boolean().optional(),...edit}).strict(),
 save_paper_route:z.object({collection,route_id:id.optional(),data:routeData,...edit}).strict(),
 list_paper_index_revisions:z.object({kind:z.enum(['paper_card','paper_route','paper_overview']),object_id:id,...page}).strict()
};
