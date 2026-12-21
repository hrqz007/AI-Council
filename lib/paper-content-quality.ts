// Structural screening only. A specific unknown is valid; truth requires human review.
export const PLACEHOLDERS=['','待补充','待补录','未核实','待补','待整理','待填写','待核实','待核','未知','不详','无','暂无','未填写','未提供','待确认','tbd','todo','unknown','n/a','na','pending'];
export function contentState(value:unknown):'EMPTY'|'PLACEHOLDER'|'SPECIFIC'{
 if(typeof value!=='string'||!value.trim())return 'EMPTY';
 const normalized=value.toLowerCase().replace(/[\s。.!！?？:：;；*#_\-（）()]/gu,'');
 return PLACEHOLDERS.includes(normalized)?'PLACEHOLDER':'SPECIFIC';
}
export const specific=(value:unknown)=>contentState(value)==='SPECIFIC';
// Only chapter bodies use this screen. A provenance/source field may legitimately be a link.
// Conservative syntax recognition, not semantic or scientific verification; never alters saved text.
export function chapterContentState(value:unknown):ReturnType<typeof contentState>|'REFERENCE_ONLY'{
 const state=contentState(value);if(state!=='SPECIFIC')return state;
 const text=String(value).replace(/^\s*#{1,6}\s+[^\n]+\n/gm,'')
  .replace(/\[[^\]\n]*\]\([^\s)]+\)/g,' REF ')
  .replace(/(?:https?:\/\/|\/\?)[^\s<>，。；,;]+/g,' REF ')
  .replace(/[*_`<>]/g,'').trim();
 const clauses=text.split(/[。；;\n，,]+/).map(s=>s.trim().replace(/[.!！:：]+$/u,'')).filter(Boolean);
 const referenceClause=(s:string)=>/^REF(?:\s+REF)*$/i.test(s)
  || /^(?:.{0,80}?(?:正文|全文|章节|精读|九章|文稿|稿件|概览|overview)\s*)?(?:请)?(?:详见|参见|见|参考|查阅)\s*.{1,160}$/iu.test(s)
  || /^(?:正文|全文|完整九章|本章|精读正文)(?:已)?(?:保存|归档|存储|收录)?(?:于|在|见)\s*.{1,160}$/u.test(s)
  || /^(?:(?:此次|本次|此处|本章|本稿|本档案)(?:为|是|仅为|只是|仅是)?)?(?:非|不是|并非|不含|尚无)(?:完整)?(?:独立)?(?:九章|精读|章节)?(?:正文|文稿|稿件)$/u.test(s)
  || /^(?:独立)?(?:档案|文稿)(?:技术)?(?:联结|链接|关联)(?:说明)?$/u.test(s)
  || /^(?:see|refer to)\s+.{1,160}$/iu.test(s)
  || /^(?:the\s+)?(?:full text|chapter|reading|report)\s+(?:is\s+)?(?:available\s+)?(?:at|in|see)\s+.{1,160}$/iu.test(s);
 return clauses.length>0&&clauses.every(referenceClause)?'REFERENCE_ONLY':'SPECIFIC';
}
export const CHAPTER_STATE_LABELS:Record<string,string>={EMPTY:'未填写',PLACEHOLDER:'仅有占位文字',REFERENCE_ONLY:'仅指向其他位置，未保存本章正文',SPECIFIC:'已保存文字；未自动验证内容质量'};
const floatingVersions=['latest','current','最新版','最新版本','当前版本','最新'];
export const fixedVersion=(value:unknown)=>specific(value)&&!floatingVersions.includes(String(value).trim().toLowerCase());
export const missingVersionSql=(expression:string)=>'('+missingContentSql(expression)+' OR lower(trim(COALESCE('+expression+",''))) IN ("+floatingVersions.map(s=>"'"+s+"'").join(',')+'))';
export function missingContentSql(expression:string){
 let normalized=`lower(COALESCE(${expression},''))`;
 for(const char of [' ','\u3000','\u00a0','\n','\r','\t','。','.','!','！','?','？',':','：',';','；','*','#','_','-','（','）','(',')'])normalized=`replace(${normalized},'${char}','')`;
 return normalized+' IN ('+PLACEHOLDERS.map(s=>"'"+s+"'").join(',')+')';
}
export const routeNameKey=(v:string)=>v.normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
