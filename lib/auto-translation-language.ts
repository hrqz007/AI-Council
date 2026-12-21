// Inspect the PDF's own text layer. Titles, filenames and upload metadata can
// be in a different language from the body. This path makes no network calls.
export type AutomaticSourceDecision='ENGLISH'|'SKIPPED_CHINESE'|'NEEDS_OCR'|'LANGUAGE_REVIEW';

const englishWords=new Set(('the and of to in for with on from by an are was were be '+
 'is that this these those we our they their which while where how '+
 'show shows results method methods analysis using used between under into '+
 'does not model models approach compared paper presents evaluate').split(' '));

function pageLanguage(text:string):'en'|'zh'|'ambiguous'|'sparse'{
 const han=(text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g)||[]).length;
 const words=text.toLowerCase().match(/[a-z]+/g)||[];
 if(/[\u3041-\u3096\u30a1-\u30fa\uac00-\ud7a3]{2}/.test(text))return 'ambiguous';
 // English abstracts, citations and Latin acronyms can appear in Chinese papers.
 if(han>=12&&han>=words.length)return 'zh';
 const familiar=words.filter(word=>englishWords.has(word));
 if(words.length>=5&&new Set(familiar).size>=2&&familiar.length>=words.length*.10&&words.length>=han*1.5)return 'en';
 // Cyrillic, Arabic and other readable scripts need language review, not OCR.
 const letters=(text.match(new RegExp('\\p{L}','gu'))||[]).length;
 return letters<12?'sparse':'ambiguous';
}

export async function classifyTranslationSource(pdf:any):Promise<AutomaticSourceDecision>{
 const pages=pdf.numPages;
 // Favour body pages over the cover, English abstract, bibliography and annexes.
 const sample=new Set([1,Math.min(2,pages),Math.min(3,pages),Math.ceil(pages*.35),Math.ceil(pages*.55),Math.ceil(pages*.7)]);
 let english=0,chinese=0,sparse=0;
 for(const number of sample){
  const page=await pdf.getPage(number);
  try{
   const content=await page.getTextContent();
   let text='';
   for(const item of content.items){
    if(typeof item.str==='string')text+=item.str.slice(0,8000-text.length)+' ';
    if(text.length>=8000)break;
   }
   const language=pageLanguage(text);
   if(language==='en')english++;
   else if(language==='zh')chinese++;
   else if(language==='sparse')sparse++;
  }finally{page.cleanup?.()}
 }
 if(sparse>sample.size/2)return 'NEEDS_OCR';
 const readable=sample.size-sparse;
 if(chinese>=readable*2/3)return 'SKIPPED_CHINESE';
 if(english>=readable*2/3)return 'ENGLISH';
 return 'LANGUAGE_REVIEW';
}
