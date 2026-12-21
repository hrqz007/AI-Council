import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const out='.sites-runtime/reading-text';fs.mkdirSync(out,{recursive:true});
for(const [source,target] of [['lib/reading-text.ts','reading-text'],['components/reading-source.tsx','reading-source'],['lib/translation-export.ts','translation-export']]){
 const compiled=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText.replaceAll("'@/lib/reading-text'","'./reading-text.mjs'").replaceAll("'./reading-text'","'./reading-text.mjs'");fs.writeFileSync(out+'/'+target+'.mjs',compiled);
}
const {readingTextBlocks}=await import('../'+out+'/reading-text.mjs'),{default:ReadingSource}=await import('../'+out+'/reading-source.mjs'),{translationExport}=await import('../'+out+'/translation-export.mjs');
const source='A Research Title\nTwo Authors\nUniversity\nAbstract\nThe measured result is 55.2% across 400 independent experimental cases,\nwith a long-term memory baseline and confidence intervals reported.\n\n1 Introduction\nWe preserve the results and\nall uncertainty statements.\n2 Methods\n- First control\n- Second control\ny = x + 1\nMethod | Result\nA | 55.2%\n```python\n    print("No execution")\n```';
const blocks=readingTextBlocks(source,true);
assert.equal(blocks[0].kind,'frontmatter');assert.ok(blocks.find(b=>b.kind==='heading'&&b.text==='Abstract'));
assert.ok(blocks.find(b=>b.kind==='paragraph'&&b.text.includes('cases, with a long-term')));
assert.equal(blocks.filter(b=>b.kind==='paragraph').length,2);
assert.equal(blocks.map(b=>b.text).join('').replace(/\s/g,''),source.replace(/\s/g,''));
for(const text of ['- First control','y = x + 1','Method | Result','A | 55.2%'])assert.ok(blocks.some(b=>b.kind==='lines'&&b.text===text));
assert.ok(blocks.some(b=>b.kind==='lines'&&b.text==='```python\n    print("No execution")\n```'));
assert.equal(readingTextBlocks('A long-\nterm result.')[0].text,'A long-term result.');
assert.equal(readingTextBlocks('Existing text without a line break.')[0].text,'Existing text without a line break.');
const render=props=>renderToStaticMarkup(React.createElement(ReadingSource,props));
const html=render({source,firstPage:true});assert.equal((html.match(/<p>/g)||[]).length,2);assert.ok(html.includes('<h3>Abstract</h3>'));
const original=render({source:'First line\nSecond line',originalLines:true});assert.ok(original.includes('First line\nSecond line'));assert.ok(original.includes('reader-original-lines'));
const dangerous='<script>alert(1)</script>\n![tracking](https://external.test/a.png)';const safe=render({source:dangerous});assert.ok(!safe.includes('<script>'));assert.ok(!safe.includes('<img'));assert.ok(safe.includes('&lt;script&gt;'));
const snapshot={paper:{id:'paper-layout-test',metadata:{title:'Reading layout fixture',authors:[]}},job:{id:'job-layout-test',state:'COMPLETED',total_chunks:1,pages:1,empty_pages:[],file_id:'file-layout-test',source_sha256:'a'.repeat(64),model:'fixture'},segments:[{ordinal:0,page:1,state:'DONE',document_id:'doc-layout-test',revision:1,document_updated_at:'2026-10-13',data:{blocks:[{id:'block-layout-test',page:1,source,zh:'中文译文原样保留。'}],glossary:[]}}],exported_at:'2026-10-13'};
const before=JSON.stringify(snapshot),exported=translationExport(snapshot,'html','bilingual');assert.ok(exported.body.includes('cases, with a long-term'));assert.ok(exported.body.includes('<h4>Abstract</h4>'));assert.ok(exported.body.includes('text-align:justify'));
assert.equal(JSON.parse(translationExport(snapshot,'json','bilingual').body).segments[0].data.blocks[0].source,source);assert.ok(translationExport(snapshot,'markdown','bilingual').body.includes(source));assert.equal(JSON.stringify(snapshot),before);
snapshot.segments[0].data.blocks[0].source=dangerous;const unsafeExport=translationExport(snapshot,'html','bilingual').body;assert.ok(!unsafeExport.includes('<script>'));assert.ok(!unsafeExport.includes('<img'));
console.log('PASS PDF line reflow, headings, literal code/formula/table preservation, original-line view, escaped React/HTML output, unchanged JSON/Markdown/source. SSR only; no browser visual QA or model call.');
