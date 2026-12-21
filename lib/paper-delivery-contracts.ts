import {z} from 'zod';
const id=z.string().min(1).max(100),text=z.string().trim().max(3000),edit={expected_revision:z.number().int().min(0),request_id:z.string().min(8).max(100),reason:z.string().trim().min(1).max(1000)};
export const deliveryNotes=z.object({source_status:z.enum(['UNKNOWN','PDF_ARCHIVED','UNAVAILABLE','NOT_REQUIRED']).default('UNKNOWN'),source_reason:text.default(''),alternative_sources:z.array(z.string().max(1000)).max(20).default([]),expected_reply_id:id.nullable().default(null),required_attachment_ids:z.array(id).max(50).default([]),step_issues:z.array(z.object({step:z.enum(['reading','card','route','source','document','attachment','overview']),code:z.string().max(100),detail:text,incident_id:z.string().max(100).optional()}).strict()).max(30).default([])}).strict();
export const deliverySchemas={
 check_paper_delivery:z.object({paper_id:id}).strict(),
 read_paper_delivery_notes:z.object({paper_id:id}).strict(),
 save_paper_delivery_notes:z.object({paper_id:id,data:deliveryNotes,...edit}).strict(),
 read_paper_delivery_draft:z.object({paper_id:id,draft_key:z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)}).strict(),
 save_paper_delivery_draft:z.object({paper_id:id,draft_key:z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),data:z.object({step:z.enum(['reading','card','route','overview','document','attachment']),tool:z.string().max(100),arguments:z.record(z.unknown()),failure:text.optional(),status:z.enum(['PENDING','SAVED']).default('PENDING')}).strict(),...edit}).strict()
};
