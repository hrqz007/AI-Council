import {EVIDENCE_VERIFICATIONS} from './paper-contracts';
export const EVIDENCE_LABELS={VERIFIED_SOURCE:'提交者标注：已核对来源',AUTHOR_REPORTED:'作者报告',INTERPRETATION:'解读推断',UNVERIFIED:'原记录标注：未核实',UNKNOWN:'缺失或未知标注'};
export function evidenceSummary(evidence:Array<{verification?:unknown}>){
 const counts:Record<string,number>=Object.fromEntries([...EVIDENCE_VERIFICATIONS,'UNKNOWN'].map(k=>[k,0]));
 for(const item of evidence){const v=item?.verification;counts[typeof v==='string'&&EVIDENCE_VERIFICATIONS.some(k=>k===v)?v:'UNKNOWN']++}
 return {total:evidence.length,verification_counts:counts,verification_labels:EVIDENCE_LABELS,
  verification_scope:'原记录 verification 字段的提交者标注；VERIFIED_SOURCE 表示已核对来源，不等于平台独立验证或结论复现。',
  unverified:counts.UNVERIFIED,unverified_definition:'兼容字段：仅统计原记录 verification=UNVERIFIED；作者报告、解读推断和未知标注分别计数。',
  platform_verification:{status:'NOT_ASSESSED_BY_THIS_CHECK',label:'平台独立验证：本结构检查未执行，也不据此判定是否曾在其他流程验证。'}};
}
