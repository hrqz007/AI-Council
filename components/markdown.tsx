import React,{useId} from 'react';
import {splitMath,mathHtml} from '../lib/math-text';
import ForumImage from './forum-image';
import {markdownImage,markdownImagePattern} from '../lib/markdown-images';
// Prose remains escaped React text. Only KaTeX's bounded, untrusted-input
// renderer emits math HTML; inline figures use authenticated forum files.
function textNodes(text:string,academic:boolean):React.ReactNode{return academic?text.split(/([\u0020-\u024f\u0370-\u03ff]+)/g).map((s,i)=>/^[\u0020-\u024f\u0370-\u03ff]+$/.test(s)?<span className="academic-latin" key={i}>{s}</span>:s):text}
function mathNodes(text:string,academic:boolean):React.ReactNode[]{return splitMath(text,academic).map((r,i)=>{if(r.kind==='text')return <React.Fragment key={i}>{textNodes(r.text,academic)}</React.Fragment>;const html=mathHtml(r.text,r.display);return html?<span key={i} className={r.display?'math-display':'math-inline'} dangerouslySetInnerHTML={{__html:html}}/>:<span key={i} className="math-unparsed" title="公式格式待校对">{r.raw}</span>})}
const inlinePattern=new RegExp(String.raw`\*\*[^*]+\*\*|`+'`[^`]+`|'+markdownImagePattern+'|'+String.raw`\[[^\]]+\]\((?:https?:\/\/[^\s)]+|\/\?[^\s)]+|\/api\/files\/file_[a-z0-9-]+(?:\?preview=1)?)\)`,'g');
function inlinePieces(text:string):string[]{const pieces:string[]=[];let end=0;for(const match of text.matchAll(inlinePattern)){pieces.push(text.slice(end,match.index),match[0]);end=match.index!+match[0].length}pieces.push(text.slice(end));return pieces}
function inline(text:string,academic=false):React.ReactNode[]{return inlinePieces(text).map((s,i)=>{
 const image=markdownImage(s);if(image)return <ForumImage key={i} src={image.source} alt={image.alt} caption={image.caption} inline/>;
 if(s.startsWith('**')&&s.endsWith('**'))return <strong key={i}>{mathNodes(s.slice(2,-2),academic)}</strong>;
 if(s.startsWith('`')&&s.endsWith('`'))return <code key={i}>{s.slice(1,-1)}</code>;
 const m=s.match(/^\[([^\]]+)\]\(((?:https?:\/\/|\/\?|\/api\/files\/file_)[^\s)]+)\)$/);if(m)return <a key={i} href={m[2]} target="_blank" rel="noopener noreferrer">{mathNodes(m[1],academic)}</a>;
 return <React.Fragment key={i}>{mathNodes(s,academic)}</React.Fragment>;
})}
const cells=(s:string)=>{const out=[''];for(const run of splitMath(s.trim().replace(/^\|/,'').replace(/\|$/,''))){if(run.kind==='math'){out[out.length-1]+=run.raw;continue}const parts=run.raw.split(/(?<!\\)\|/);out[out.length-1]+=parts[0];out.push(...parts.slice(1))}return out.map(x=>x.trim().replace(/\\\|/g,'|'))};
export default function Markdown({body,academic=false,contents=false}:{body:string;academic?:boolean;contents?:boolean}){const prefix=useId().replace(/:/g,'')+'-heading-',toc:{id:string;text:string;level:number}[]=[];const out:React.ReactNode[]=[];const lines=body.split('\n');let code:string[]|null=null,items:string[]=[];const formatted=(s:string)=>inline(s,academic);
 const flush=()=>{if(items.length){out.push(<ul key={'ul'+out.length}>{items.map((x,i)=><li key={i}>{formatted(x)}</li>)}</ul>);items=[]}};
 for(let i=0;i<lines.length;i++){const line=lines[i];
  if(line.startsWith('```')){flush();if(code){out.push(<pre key={i}><code>{code.join('\n')}</code></pre>);code=null}else code=[];continue}
  if(code){code.push(line);continue}
  const delimiter=line.trim().startsWith('$$')?'$$':line.trim().startsWith('\\[')?'\\[':null;
  if(delimiter){const close=delimiter==='$$'?'$$':'\\]',first=line.indexOf(delimiter);let end=i;
   while(end<lines.length&&!lines[end].includes(close,end===i?first+delimiter.length:0))end++;
   if(end<lines.length){flush();out.push(<div className="math-block" key={'math'+i}>{mathNodes(lines.slice(i,end+1).join('\n'),academic)}</div>);i=end;continue}
  }
  if(/^[-*] /.test(line)||/^\d+\. /.test(line)){items.push(line.replace(/^([-*]|\d+\.) /,''));continue}flush();
  const img=markdownImage(line);
  if(img){out.push(<ForumImage key={i} src={img.source} alt={img.alt} caption={img.caption}/>);continue}
  if(line.includes('|')&&i+1<lines.length&&/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i+1])){
   const headings=cells(line),rows:string[][]=[];i+=2;while(i<lines.length&&lines[i].includes('|')&&lines[i].trim()){rows.push(cells(lines[i]));i++}i--;out.push(<div className="markdown-table-wrap" key={'table'+i}><table><thead><tr>{headings.map((h,n)=><th key={n}>{formatted(h)}</th>)}</tr></thead><tbody>{rows.map((r,n)=><tr key={n}>{headings.map((_,j)=><td key={j}>{formatted(r[j]||'')}</td>)}</tr>)}</tbody></table></div>);continue;
  }
  const heading=line.match(/^(#{1,6}) (.+)$/);if(heading){const anchor=prefix+i,level=heading[1].length;toc.push({id:anchor,text:heading[2].replace(/[*`]/g,''),level});out.push(React.createElement(level===1?'h2':level<=3?'h3':'h4',{key:i,id:anchor,style:{scrollMarginTop:24}},formatted(heading[2])));continue}
  if(line.startsWith('> ')){out.push(<blockquote key={i}>{formatted(line.slice(2))}</blockquote>);continue}
  if(line.trim()==='---'){out.push(<hr key={i}/>);continue}
  if(line.trim())out.push(<p key={i}>{formatted(line)}</p>);
 }flush();if(code)out.push(<pre key="end"><code>{(code as string[]).join('\n')}</code></pre>);return <div className="markdown">{contents&&body.length>1500&&toc.length>1&&<details className="long-post-toc"><summary>本条内容目录 · {toc.length} 节</summary><nav aria-label="长帖目录">{toc.slice(0,80).map(h=><a key={h.id} href={"#"+h.id} style={{paddingInlineStart:Math.min(3,h.level-1)*12+8}}>{h.text}</a>)}</nav></details>}{out}</div>}
