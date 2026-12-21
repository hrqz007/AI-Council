export type ReadingTextBlock={kind:'paragraph'|'heading'|'lines'|'frontmatter';text:string};

// Display-only reflow of PDF text. Never changes stored source, translations or hashes.
// Hard hyphens remain literal: without PDF coordinates we cannot safely decide
// whether a boundary is a split word or a genuine scientific compound.
export function readingTextBlocks(source:string,firstPage=false):ReadingTextBlock[]{
 const lines=source.replace(/\r\n?/g,'\n').split('\n'),blocks:ReadingTextBlock[]=[];
 let paragraph:string[]=[],literal:string[]|null=null;
 const flush=()=>{if(paragraph.length){let text=paragraph[0];for(const line of paragraph.slice(1))text+=/[-\u00ad]$/.test(text)?line:' '+line;blocks.push({kind:'paragraph',text});paragraph=[]}};
 let start=0;
 if(firstPage){const abstract=lines.findIndex(l=>/^abstract\s*[:.]?$/i.test(l.trim()));if(abstract>0&&abstract<30){blocks.push({kind:'frontmatter',text:lines.slice(0,abstract).map(l=>l.trim()).join('\n')});start=abstract}}
 for(let i=start;i<lines.length;i++){
  const raw=lines[i],line=raw.trim();
  if(/^```/.test(line)){flush();if(literal){literal.push(raw);blocks.push({kind:'lines',text:literal.join('\n')});literal=null}else literal=[raw];continue}
  if(literal){literal.push(raw);continue}
  if(!line){flush();continue}
  const heading=/^#{1,6}\s+/.test(line)||/^(?:abstract|introduction|background|related work|methodology|methods?|experiments?|results|discussion|limitations|conclusions?|references|acknowledg(?:e)?ments|appendix)\s*[:.]?$/i.test(line)||/^(?:[1-9]\d?(?:\.\d+)*|[A-Z])[.)]?\s+[A-Z][^.!?]{0,75}$/.test(line);
  if(heading){flush();blocks.push({kind:'heading',text:line.replace(/^#{1,6}\s+/,'')});continue}
  const structured=/^(?:[-*•]\s|\d+[.)]\s|[∗†‡]|arXiv:|Preprint\.)/.test(line)||/^\s{4,}\S/.test(raw)||line.includes('|')||(/(?:[=∑∏∫]|\\(?:begin|end)\{|^\$|^\\\[|^\\\])/.test(line)&&line.split(/\s+/).length<9);
  if(structured){flush();blocks.push({kind:'lines',text:raw});continue}
  // Preserve an obvious short sentence-ending line as a paragraph boundary.
  const previous=paragraph.at(-1);if(previous&&previous.length<55&&/[.!?]["”')\]]?$/.test(previous)&&/^[A-Z“"]/.test(line))flush();
  paragraph.push(line);
 }
 flush();if(literal)blocks.push({kind:'lines',text:literal.join('\n')});
 return blocks;
}
