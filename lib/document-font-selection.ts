import type {FontKey} from './document-fonts';

type FontCoverage={getCharacterSet:()=>number[]};
// null means keep this grapheme visible in the browser snapshot. Never encode
// .notdef, replace the user's character, or abort an entire paper for one glyph.
export type DocumentFontSelector=(text:string,preferred:FontKey)=>FontKey|null;

// Computed CSS names only the preferred font, not the font the browser used
// for each glyph. Match the reader's bundled fallback chain before PDF encoding.
export function createDocumentFontSelector(fonts:Record<FontKey,FontCoverage>):DocumentFontSelector{
 const coverage=new Map(Object.entries(fonts).map(([key,font])=>[key,new Set(font.getCharacterSet())]));
 return (text,preferred)=>{
  const points=Array.from(text,c=>c.codePointAt(0)!);
  const order:FontKey[]=preferred==='song'?['song','times','math']:[preferred,'song','times','math'];
  for(const key of new Set(order))if(points.every(cp=>coverage.get(key)?.has(cp)))return key;
  return null;
 };
}
