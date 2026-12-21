import {agentSourcePage} from './agent-translation-layout';

export const SOURCE_CONTEXT_VERSION='adjacent-page-context-v2';
type Block={id:string;page:number;source:string};
type PageSource=ReturnType<typeof agentSourcePage>;
export type Continuation={id:string;method:string;fragments:Block[];joined_text:string};

// Only content/parser failures can skip a page. Network, storage and database
// exceptions must leave the cursor intact so a later attempt can recover it.
export function isPdfExtractionFailure(error:unknown){
 if(!(error instanceof Error))return false;
 return ['InvalidPDFException','PasswordException','FormatError','ZodError'].includes(error.name)||
  /^(单个原文区域超过10000字符|PDF 页面超过布局处理上限)/.test(error.message);
}

// These are reading-context hints only. Physical blocks, original bytes, IDs,
// source hashes and page layouts are never rewritten by continuity detection.
const clean=(s:string)=>s.replace(/\s+/g,' ').trim();
const damaged=(s:string)=>/[\u0001-\u0008\u000b\u000c\u000e-\u001f\uFFFD\uFFF9-\uFFFB]/.test(s);
function peripheral(b:Block){
 const s=clean(b.source);
 if(/@|https?:\/\/|^arXiv:|©|^Copyright\b|^Main contact:|^Corresponding authors?\b|^Work done\b/i.test(s)&&s.length<600)return true;
 if(/^(?:Figure|Fig\.|Table|Algorithm)\s*\d/i.test(s))return true;
 const tokens=s.split(/\s+/),numeric=tokens.filter(t=>/^[+\-−]?\d+(?:[.,]\d+)*(?:[%¢])?$/.test(t)).length;
 // Tables can be split into a header, several numeric rows and a caption,
 // or merged with their own caption. They remain source blocks for translation;
 // only the proposed cross-page body link skips these strongly marked regions.
 if(numeric>=8&&/\b(?:Table|Figure)\s+\d+\s*[|:]/i.test(s))return true;
 if(s.length<180&&/^(?:Model|Method)\b/.test(s)&&/\b(?:Budget|Acc|Accuracy|Resources|Cost|Benchmark)\b/i.test(s)&&!/[.!?]/.test(s))return true;
 if(numeric>=4&&numeric/tokens.length>.45&&(s.match(/[A-Za-z][A-Za-z'-]*/g)||[]).length<16)return true;
 if(/^\d+(?:\.\d+)*\s+[A-Z][^.!?]{0,120}$/.test(s))return true;
 // Short title/diagram labels have no sentence punctuation. Lower-case tails
 // remain eligible: "additional tool calls." is real body text, not a heading.
 const words=s.match(/[A-Za-z][A-Za-z'-]*/g)||[],titleRatio=words.length?words.filter(w=>/^[A-Z]/.test(w)).length/words.length:0;
 return s.length<240&&titleRatio>=.55&&!/[.!?,;]/.test(s);
}
export function linkAdjacentPages(left:Block[],right:Block[]):Continuation[]{
 const a=left.filter(b=>!peripheral(b)).at(-1),b=right.find(b=>!peripheral(b));
 if(!a||!b||b.page!==a.page+1||a.source.length<60||damaged(a.source)||damaged(b.source))return [];
 const end=a.source.trim(),start=b.source.trim();
 // Conservative: do not join complete sentences, new headings, capitalized
 // paragraphs, formulas or blank/scanned pages merely because pages are adjacent.
 if(/[.!?;:][\s)\]”’"']*$/.test(end)||!/[A-Za-z\-]$/.test(end)||!/^['“"(]*[a-z]/.test(start))return [];
 if(a.source.length+b.source.length>12000)return [];
 const fragments=[a,b].map(x=>({id:x.id,page:x.page,source:x.source}));
 return [{id:a.id+'~'+b.id,method:'unfinished-sentence-and-lowercase-continuation',fragments,joined_text:a.source+'\n'+b.source}];
}
async function extractPage(pdf:any,page:number):Promise<PageSource>{
 const pg=await pdf.getPage(page),base=pg.getViewport({scale:1}),scale=Math.min(2,1600/base.width,Math.sqrt(3000000/(base.width*base.height)));
 return agentSourcePage(await pg.getTextContent(),pg.getViewport({scale}),page,scale);
}
export async function sourceWithPageContext(pdf:any,page:number,tolerateNeighborErrors=false){
 const unavailable_pages:number[]=[];
 const neighbor=async(n:number)=>{try{return await extractPage(pdf,n)}catch(error){if(!tolerateNeighborErrors||!isPdfExtractionFailure(error))throw error;unavailable_pages.push(n);return null}};
 const current=await extractPage(pdf,page),previous=page>1?await neighbor(page-1):null,next=page<pdf.numPages?await neighbor(page+1):null;
 const continuations=[...(previous?linkAdjacentPages(previous.blocks,current.blocks):[]),...(next?linkAdjacentPages(current.blocks,next.blocks):[])];
 const edge=(blocks:Block[],tail:boolean)=>{const body=blocks.filter(b=>!peripheral(b)),picked=tail?body.slice(-2):body.slice(0,2);return picked.map(b=>({id:b.id,page:b.page,source:tail?b.source.slice(-800):b.source.slice(0,800),truncated:b.source.length>800}))};
 return {...current,context:{version:SOURCE_CONTEXT_VERSION,continuations,unavailable_pages,previous_page:previous?edge(previous.blocks,true):[],next_page:next?edge(next.blocks,false):[],notice:'相邻页仅作理解上下文；按 fragments 的原页码、ID和原文对应。连接是版面启发式，应核对原PDF；不得把上下文重复翻译到目标段。'}};
}
export function contextForBlock(source:Awaited<ReturnType<typeof sourceWithPageContext>>,block:Block){
 const at=source.blocks.findIndex(b=>b.id===block.id),links=source.context.continuations.filter(x=>x.fragments.some(b=>b.id===block.id)),body=source.blocks.filter(b=>!peripheral(b));
 const edge=body[0]?.id===block.id||body.at(-1)?.id===block.id;
 return {previous:source.blocks[at-1]?.source.slice(-800)||'',next:source.blocks[at+1]?.source.slice(0,800)||'',context_version:SOURCE_CONTEXT_VERSION,continuations:links,...(edge?{previous_page:source.context.previous_page,next_page:source.context.next_page}:{}),target:{id:block.id,page:block.page}};
}
