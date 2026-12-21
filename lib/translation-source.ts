// PDF layout regions can contain only mathematical notation. Preserve those
// bytes locally instead of buying a translation or requiring invented Chinese.
// This is deliberately narrow: captions, prose, references and pseudocode still
// go through translation, even when they contain an equation or an English name.
const mathWords=new Set(['log','ln','exp','sin','cos','tan','sqrt','argmax','argmin','max','min','lim','sup','inf','det','diag','tr','Var','Cov','Pr','SFT','RL','KL','MSE','CE']);
// Named identifiers occur in CS equations too. Require a relation plus mathematical
// context for every name; a vocabulary whitelist alone misses new variable names.
function namedEquation(text:string):boolean{
 if(!/[=<>≤≥≈≠∝∈∉⊆⊂]/.test(text))return false;
 const words=[...text.matchAll(/[A-Za-z]+/g)];
 const prose=/^(?:where|which|when|while|the|this|that|these|those|with|without|and|or|if|then|else|return|for|from|to|of|is|are|be|by|we|our|as|not|denotes|let|figure|table|equation)$/i;
 for(const w of words){
  if(w[0].length===1||mathWords.has(w[0]))continue;
  if(prose.test(w[0]))return false;
  const before=text.slice(0,w.index).trimEnd(),after=text.slice(w.index!+w[0].length);
  // A single-letter suffix is an extracted subscript; functions have parentheses;
  // a bare name must occupy an assignment or a delimited set/argument slot.
  if(/^\s+[a-zα-ω](?=\s|[=<>≤≥≈≠∈⊆,)}\]])/u.test(after)||/^\s*\(/.test(after))continue;
  if((!before||/[({[,=:]$/.test(before))&&/^\s*(?:[:=]|[,)}\]])/.test(after))continue;
  return false;
 }
 const rest=text.replace(/[A-Za-zα-ωΑ-Ωϵϕϑς]+/g,'');
 return /^[\s\d.,;:()[\]{}+\-*\/\\=<>|_^~%±−×÷⋅…∞∗′″\u2190-\u22ff]*$/.test(rest);
}
export function sourcePreservationReason(source:unknown):'formula'|'numeric'|null{
 if(typeof source!=='string'||!source.trim())return null;
 // PDF text can separate the combining negation overlay from '='. Normalize only
 // for classification: the persisted source and PDF manifest remain byte-for-byte.
 const text=source.normalize('NFKC').replace(/\u0338\s*=/g,'≠').replace(/=\s*\u0338/g,'≠').trim();
 const symbols=/^[\s\d.,;:()[\]{}+\-*\/\\=<>|_^~%±−×÷⋅…∞∗′″\u2190-\u22ff]*$/;
 if(symbols.test(text))return 'numeric';
 if(!/[=<>+*\/≤≥≈≠∝∑∏∫∼→←↔−×÷∗]/.test(text))return null;
 let unknownWord=false;
 const rest=text.replace(/[A-Za-z]+/g,word=>{if(word.length>1&&!mathWords.has(word))unknownWord=true;return ''}).replace(/[α-ωΑ-Ωϵϕϑς]/g,'');
 return !unknownWord&&symbols.test(rest)||namedEquation(text)?'formula':null;
}
export function canPreserveSource(chunk:any):boolean{
 return !!chunk&&!!sourcePreservationReason(chunk.source)&&(chunk.state==='PENDING'||chunk.state==='FAILED'&&/^(?:TRANSLATION_PROVIDER|DEEPSEEK)_NO_CHINESE$/.test(chunk.error_code||''));
}
