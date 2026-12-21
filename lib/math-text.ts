import katex from 'katex';

export type MathRun={kind:'text'|'math';text:string;raw:string;display:boolean};
const escaped=(s:string,i:number)=>{let n=0;while(i>0&&s[--i]==='\\')n++;return n%2===1};
// Explicit TeX first; currency and unmatched delimiters stay ordinary text.
export function splitMath(text:string,bare=false):MathRun[]{
 const runs:MathRun[]=[];let start=0,i=0;
 const plain=(s:string)=>{if(s)runs.push(...(bare?splitBareMath(s):[{kind:'text' as const,text:s,raw:s,display:false}]))};
 while(i<text.length){
  if(escaped(text,i)){i++;continue}
  const open=text.startsWith('$$',i)?'$$':text.startsWith('\\[',i)?'\\[':text.startsWith('\\(',i)?'\\(':text[i]==='$'?'$':'';
  if(!open){i++;continue}
  const close=open==='\\['?'\\]':open==='\\('?'\\)':open;let end=text.indexOf(close,i+open.length);
  while(end>=0&&escaped(text,end))end=text.indexOf(close,end+close.length);
  const body=end<0?'':text.slice(i+open.length,end);
  if(end<0||!body.trim()||(open==='$'&&(/\n/.test(body)||/^\s|\s$/.test(body)))){i+=open.length;continue}
  plain(text.slice(start,i));runs.push({kind:'math',text:body,raw:text.slice(i,end+close.length),display:open==='$$'||open==='\\['});i=end+close.length;start=i;
 }
 plain(text.slice(start));return runs;
}
function splitBareMath(text:string):MathRun[]{
 const runs:MathRun[]=[];let start=0;
 // Only single-letter variables with explicit scripts. Never infer a missing
 // subscript from spaces, and don't turn paths, snake_case or prose into math.
 const re=/[A-Za-z\u0391-\u03c9](?:['′])?(?:[_^](?:\{[^{}\n]{1,60}\}|\\[a-zA-Z]+|[A-Za-z0-9\u0391-\u03c9]+))+(?:\([^()\n]{0,100}\))?/g;
 for(const m of text.matchAll(re)){
  const at=m.index!;if(at>0&&/[A-Za-z0-9_\\/.:]/.test(text[at-1]))continue;
  const raw=m[0],after=text[at+raw.length];if(after&&/[A-Za-z0-9_/.]/.test(after))continue;
  if(at>start)runs.push({kind:'text',text:text.slice(start,at),raw:text.slice(start,at),display:false});
  const tex=raw.replace(/′/g,"'").replace(/([_^])([A-Za-z0-9\u0391-\u03c9]+)/g,(_,op,value)=>op+'{'+value+'}');
  runs.push({kind:'math',text:tex,raw,display:false});start=at+raw.length;
 }
 if(start<text.length)runs.push({kind:'text',text:text.slice(start),raw:text.slice(start),display:false});return runs;
}
export function mathHtml(tex:string,display=false):string|null{
 if(tex.length>8000)return null;
 try{return katex.renderToString(tex,{displayMode:display,output:'htmlAndMathml',throwOnError:true,strict:'ignore',trust:false,maxExpand:200,maxSize:20,macros:{}})}catch{return null}
}
