import {CARD_FIELDS} from './paper-index-contracts';
export const MAINTENANCE_LABELS:Record<string,string>={UNCLASSIFIED:'新增 / 待归类',BACKFILL:'短卡待补',SOURCE_CHANGED:'来源变化待复核',ADDED:'整理后新增',UPDATED:'整理后变更',ANY:'全部待处理'};
export const reasonLabels:Record<string,string>={NO_CARD:'尚无统一短卡',UNKNOWN_KIND:'尚未区分外部论文或内部报告',NO_ROUTE:'尚未归入路线',CARD_DRAFT:'短卡尚在整理',MISSING_FIELDS:'短卡字段或固定版本未补齐',METADATA_CHANGED:'原论文元数据版本已变化',PDF_CHANGED:'当前原文 PDF 与短卡固定来源不同',SOURCE_UNAVAILABLE:'短卡固定来源已不可用或校验值变化',READING_CHANGED:'原精读或独立精读在短卡整理后更新'};
export const memberExists="EXISTS(SELECT 1 FROM paper_route_members m JOIN paper_routes r ON r.id=m.route_id WHERE m.paper_id=p.id AND json_extract(r.data,'$.active')=1 AND r.collection=CASE WHEN t.is_test=1 THEN 'test' ELSE 'research' END)";
export const unclassifiedSql="(c.id IS NULL OR json_extract(c.data,'$.record_kind')='UNKNOWN' OR NOT "+memberExists+')';
export const sourceChangedSql="(c.id IS NOT NULL AND (c.metadata_revision!=p.revision OR (json_extract(c.data,'$.source_pdf_id') IS NOT NULL AND (json_extract(c.data,'$.source_pdf_id')!=COALESCE(p.primary_pdf_id,'') OR sf.id IS NULL OR sf.deleted_at IS NOT NULL OR sf.state!='READY' OR COALESCE(c.source_sha256,'')!=sf.sha256)) OR COALESCE(lr.updated_at,'')>c.updated_at OR COALESCE(pd.document_updated_at,'')>c.updated_at))";
export const recordChangedAtSql="MAX(p.updated_at,COALESCE(c.updated_at,''),COALESCE(lr.updated_at,''),COALESCE(pd.document_updated_at,''))";
export function cardMaintenance(row:any,data:any,routes:any[],missing:string[]){
 const reasons:string[]=[];
 if(!row.card_revision)reasons.push('NO_CARD');
 if(data.record_kind==='UNKNOWN')reasons.push('UNKNOWN_KIND');
 if(!routes.some(r=>r.active))reasons.push('NO_ROUTE');
 if(row.card_revision&&data.curation_state!=='CURATED')reasons.push('CARD_DRAFT');
 if(row.card_revision&&missing.length)reasons.push('MISSING_FIELDS');
 if(row.card_revision){
  if(row.metadata_revision!==row.revision)reasons.push('METADATA_CHANGED');
  if(data.source_pdf_id&&data.source_pdf_id!==row.primary_pdf_id)reasons.push('PDF_CHANGED');
  if(data.source_pdf_id&&(!row.fixed_source_id||row.fixed_source_deleted||row.fixed_source_state!=='READY'||row.fixed_source_sha!==row.source_sha256))reasons.push('SOURCE_UNAVAILABLE');
  if((row.reading_updated_at||'')>row.card_updated_at||(row.document_updated_at||'')>row.card_updated_at)reasons.push('READING_CHANGED');
 }
 const source_changed=reasons.some(r=>['METADATA_CHANGED','PDF_CHANGED','SOURCE_UNAVAILABLE','READING_CHANGED'].includes(r));
 return {source_changed,reasons:reasons.map(code=>({code,label:reasonLabels[code]})),queues:[...(reasons.some(r=>['NO_CARD','UNKNOWN_KIND','NO_ROUTE'].includes(r))?['UNCLASSIFIED']:[]),...(data.curation_state!=='CURATED'||missing.length?['BACKFILL']:[]),...(source_changed?['SOURCE_CHANGED']:[])],missing_field_labels:missing.map(k=>(CARD_FIELDS as any)[k]||({record_kind:'记录类别',route_ids:'所属路线',fixed_version:'固定版本',provenance:'短卡来源'} as any)[k]||k)};
}
// Only flag explicit library headcounts, never model sizes, benchmark figures or historical dates.
export const manualCountPattern=/(?:本库|库内|共收录|已收录)\s*(?:共|有|现有)?\s*\d+\s*(?:条|篇|份)|\d+\s*(?:条外部论文|份内部综合报告|外部条目)/u;
