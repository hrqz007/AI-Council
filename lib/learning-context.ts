export const cleanText=(s:string)=>String(s||'').normalize('NFKC').replace(/\u00ad/g,'').replace(/-\s*\n\s*(?=[a-z])/g,'').replace(/\s+/g,' ').trim();
export function targetRange(context:string,target:string,offset=0):[number,number]|null{
 const text=cleanText(context),word=cleanText(target);if(!word)return null;
 const escaped=word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const match=new RegExp('(?<![\\p{L}\\p{N}_])'+escaped+'(?![\\p{L}\\p{N}_])','iu').exec(text.slice(offset));
 if(match)return [offset+match.index,offset+match.index+match[0].length];
 // Non-word selections (formula fragments, Chinese and partial words) stay visible.
 const at=text.toLocaleLowerCase().indexOf(word.toLocaleLowerCase(),offset);return at<0?null:[at,at+word.length];
}
export function sentenceContext(context:string,target:string,offset=0){
 const text=cleanText(context),word=cleanText(target),range=targetRange(text,word,offset);if(!range)return word;
 const bounds=[0];for(const m of text.matchAll(/[.!?。！？]+[”’"')\]]*(?:\s+|$)/g)){
  const end=m.index!+m[0].length,prefix=text.slice(0,m.index!+1);
  if(/(?:\b(?:e\.g|i\.e|et al|Fig|Figs|Eq|Eqs|Sec|Ref|Refs|Dr|Mr|Mrs|Prof|vs|etc)|\b[A-Z])\.$/i.test(prefix))continue;
  bounds.push(end);
 }
 if(bounds.at(-1)!==text.length)bounds.push(text.length);
 let start=0,end=text.length;for(const b of bounds){if(b<=range[0])start=b;if(b>=range[1]){end=b;break}}
 return text.slice(start,end).trim();
}

export function selectionOffset(layer:HTMLElement,range:Range,context:string){
 // PDF.js places separate text spans beside each other; Range.toString omits
 // the spaces and line breaks inserted in sourceContext. Map through a compact
 // string so repeated words use the sentence actually selected by the reader.
 const prefix=range.cloneRange();prefix.setStart(layer,0);prefix.setEnd(range.startContainer,range.startOffset);
 const compact=(s:string)=>s.normalize('NFKC').replace(/[\s\u00ad-]/g,'');
 const before=compact(prefix.toString()),text=cleanText(context);
 if(!compact(text).startsWith(before))return 0;
 let count=0;for(let i=0;i<text.length;i++){if(count>=before.length)return i;if(compact(text[i]))count++}return 0;
}
