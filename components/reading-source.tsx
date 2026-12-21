import {readingTextBlocks} from '@/lib/reading-text';

export default function ReadingSource({source,firstPage=false,originalLines=false}:{source:string;firstPage?:boolean;originalLines?:boolean}){
 if(originalLines)return <div className="reader-source-text reader-original-lines">{source}</div>;
 return <div className="reader-source-text">{readingTextBlocks(source,firstPage).map((b,i)=>b.kind==='heading'?<h3 key={i}>{b.text}</h3>:b.kind==='paragraph'?<p key={i}>{b.text}</p>:<div key={i} className={'reader-source-'+b.kind}>{b.text}</div>)}</div>;
}
