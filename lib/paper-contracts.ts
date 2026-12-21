import {z} from 'zod';
import { PDF_SOURCE_URL_MAX } from './file-transfer-capabilities';
export const READING_STATES=['TO_READ','READING','READ','NEEDS_MORE'] as const;
export const READING_LABELS:Record<string,string>={TO_READ:'待读',READING:'解读中',READ:'已解读',NEEDS_MORE:'需要补充'};
export const PAPER_SECTIONS={overview:'论文速览',motivation:'科学问题与研究动机',method:'方法与核心机制',experiments:'实验设计',results:'主要结果',limitations:'失败案例与研究局限',reproducibility:'可复现性与资源',implications:'对我们科研的启发',evidence_notes:'原文证据与未核实事项'};
export const EVIDENCE_VERIFICATIONS=['VERIFIED_SOURCE','AUTHOR_REPORTED','INTERPRETATION','UNVERIFIED'] as const;
export const BRIEF_FIELDS={one_liner:'一句话概括',verified_findings:'最重要的已核实发现（3—5条，注明依据）',method_result:'核心方法与主要实验结果',limitations:'关键失败案例或不足',check_locations:'优先复核的页码、图表',task_value:'对当前科研任务的价值（候选分析）',open_questions:'未解决问题与待核查事项'};
const id=z.string().min(1).max(100),request=z.string().min(8).max(100),url=z.string().max(2000).refine(v=>!v||safeWebUrl(v),'仅允许无凭据的 HTTPS 来源网址');
export function safeWebUrl(v:string){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port}catch{return false}}
// Asset provenance is stored as a link, including publicly routed HTTPS ports.
const assetSourceUrl = z.string().max(PDF_SOURCE_URL_MAX).refine(value => {
 if (!value) return true;
 try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password; }
 catch { return false; }
}, '仅允许无凭据的 HTTPS 来源网址');
const list=z.array(z.string().trim().min(1).max(200)).max(40);
export const paperMetadata=z.object({title:z.string().trim().min(1).max(500),title_zh:z.string().max(500).default(''),authors:list.default([]),year:z.number().int().min(1600).max(2200).nullable().default(null),venue:z.string().max(300).default(''),publication_status:z.string().max(120).default('未核实'),doi:z.string().max(300).default(''),arxiv_id:z.string().max(100).default(''),arxiv_version:z.string().max(30).default(''),official_url:url.default(''),pdf_source_url:url.default(''),code_url:url.default(''),abstract:z.string().max(12000).default(''),fields:list.default([]),keywords:list.default([]),tags:list.default([])}).strict();
const edit={expected_revision:z.number().int().min(1),request_id:request,reason:z.string().trim().min(1).max(1000)};
const page={limit:z.number().int().min(1).max(50).default(20),offset:z.number().int().min(0).max(100000).default(0)};
const section=z.enum(Object.keys(PAPER_SECTIONS) as [string,...string[]]);
const sections=z.object(Object.fromEntries(Object.keys(PAPER_SECTIONS).map(k=>[k,z.string().max(12000).optional()]))).strict();
const brief=z.object(Object.fromEntries(Object.keys(BRIEF_FIELDS).map(k=>[k,z.string().max(1600).optional()]))).strict();
const evidence=z.object({id:z.string().min(1).max(80),file_id:id.nullable(),page:z.number().int().min(1).max(100000).nullable(),section:z.string().max(200),figure_table:z.string().max(200).default(''),quote:z.string().max(1000).default(''),explanation:z.string().max(3000),verification:z.enum(EVIDENCE_VERIFICATIONS),source_version:z.string().max(200).default('')}).strict();
export const paperSchemas={
 list_papers:z.object({q:z.string().max(200).optional(),author:z.string().max(120).optional(),year:z.number().int().optional(),field:z.string().max(100).optional(),reading_state:z.enum(READING_STATES).optional(),reader:z.string().max(48).optional(),collection:z.enum(['research','test','all']).default('research'),updated_since:z.string().datetime().optional(),task_id:id.optional(),...page}).strict(),
 create_paper:z.object({metadata:paperMetadata,source_input:z.string().max(2000).optional(),reader:z.string().max(48).default(''),is_test:z.boolean().default(false),attribution:z.string().max(48).optional(),request_id:request}).strict(),
 read_paper:z.object({paper_id:id}).strict(),
 update_paper:z.object({paper_id:id,...edit,metadata:paperMetadata.partial().optional(),reading_state:z.enum(READING_STATES).optional(),reader:z.string().max(48).optional(),is_test:z.boolean().optional()}).strict(),
 read_paper_brief:z.object({paper_id:id}).strict(),
 read_paper_report:z.object({paper_id:id,sections:z.array(section).min(1).max(3).default(['overview']),evidence_id:z.string().max(80).optional(),...page}).strict(),
 update_paper_reading:z.object({paper_id:id,...edit,expected_revision:z.number().int().min(0),sections:sections.optional(),brief:brief.optional(),evidence:z.array(evidence).max(60).optional(),source_pdf_id:id.nullable().optional()}).strict(),
 read_paper_discussion:z.object({paper_id:id,reply_id:id.optional(),...page}).strict(),
 post_paper_reply:z.object({paper_id:id,body:z.string().trim().min(1).max(40000),reply_to_id:id.optional(),attribution:z.string().max(48).optional(),request_id:request}).strict(),
 link_paper_task:z.object({paper_id:id,topic_id:id,active:z.boolean(),note:z.string().max(2000).default(''),...edit}).strict(),
 link_paper_attachment:z.object({paper_id:id,attachment_id:id,role:z.enum(['PDF','SUPPLEMENT','FIGURE','OTHER']),version_label:z.string().max(200).default(''),source_url:assetSourceUrl.default(''),make_primary:z.boolean().default(false),...edit}).strict(),
 fetch_paper_pdf:z.object({paper_id:id,source_url:z.string().max(PDF_SOURCE_URL_MAX),request_id:request}).strict(),
 list_paper_revisions:z.object({paper_id:id,kind:z.enum(['paper','paper_reading']).default('paper'),...page}).strict(),
};
