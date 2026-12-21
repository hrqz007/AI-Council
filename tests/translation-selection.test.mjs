import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
const dir=fs.mkdtempSync(path.resolve('.sites-runtime/selection-test-'));
try{
 for(const name of ['translation-selection','file-transfer-capabilities']){
  const source=ts.transpileModule(fs.readFileSync('lib/'+name+'.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'");
  fs.writeFileSync(dir+'/'+name+'.mjs',source);
 }
 const {loadTranslationSelection,wholeTranslationRange,translationSelectionIssue,partitionTranslationSelection,translationSelectionError}=await import(dir+'/translation-selection.mjs');
 const primary={id:'main',sha256:'a'.repeat(64),size_bytes:100,state:'READY',mime_type:'application/pdf'};
 const calls=[];let data={paper:{id:'paper-a',primary_pdf_id:'main',metadata:{title:'A'}},files:[{...primary,id:'supplement'},primary]};
 const call=async(name,args)=>{calls.push({name,args});if(name==='openai_translation_source_info')return {...data,pages:15,file:data.files.find(f=>f.id===data.paper.primary_pdf_id)};throw Error('Unexpected mutation or paid call: '+name)};
 const a=await loadTranslationSelection({id:'paper-a'},call,true);
 assert.equal(a.file_id,'main');assert.equal(a.from,1);assert.equal(a.to,15);assert.equal(calls.length,1);
 assert.deepEqual(calls[0],{name:'openai_translation_source_info',args:{paper_id:'paper-a',include_pages:true}});
 const range=await wholeTranslationRange({...a,block_text:'p1-b0'},call);assert.equal(range.block_text,'');
 data={...data,paper:{...data.paper,primary_pdf_id:null}};
 await assert.rejects(()=>loadTranslationSelection({id:'ambiguous'},call,true),/多个 PDF/);
 data={...data,files:[]};await assert.rejects(()=>loadTranslationSelection({id:'missing'},call,true),/尚无/);
 assert.match(translationSelectionIssue([]),/先选择/);
 assert.equal(translationSelectionIssue([a,{...a,paper_id:'b',from:1,to:185}]),'');
 assert.match(translationSelectionIssue([a,{...a,paper_id:'b',to:186}]),/201 页/);
 assert.match(translationSelectionIssue([a,{...a}]),/重复/);
 for(const update of [{from:0},{from:16,to:15},{from:1.5},{to:201},{to:''},{size_bytes:100000001}])assert.ok(translationSelectionIssue([{...a,...update}]));
 assert.match(translationSelectionIssue(Array.from({length:21},(_,i)=>({...a,paper_id:String(i)}))),/20 篇/);
 const dozen=Array.from({length:12},(_,i)=>({...a,paper_id:'bulk-'+i,to:30}));
 const grouped=partitionTranslationSelection([],dozen);
 assert.equal(grouped.added.length,6);assert.equal(grouped.deferred.length,6);assert.equal(grouped.pages,180);
 assert.equal(new Set([...grouped.added,...grouped.deferred].map(x=>x.paper_id)).size,12);
 const tail=partitionTranslationSelection(grouped.added,[{...a,to:20},{...a,paper_id:'wait',to:1}]);
 assert.equal(tail.pages,200);assert.equal(tail.deferred[0].paper_id,'wait');
 assert.match(translationSelectionError({message:'读取失败',incident:'test-incident'}),/test-incident/);
 data={paper:{id:'paper-a',primary_pdf_id:'main',metadata:{title:'A'}},files:[primary]};
 let retries=0;const transient=async(name,args)=>{if(retries++===0)throw Object.assign(Error('busy'),{code:'DATABASE_BUSY'});return call(name,args)};
 assert.equal((await loadTranslationSelection({id:'paper-a'},transient,true)).to,15);assert.equal(retries,2);
 retries=0;await assert.rejects(()=>loadTranslationSelection({id:'paper-a'},async()=>{retries++;throw Object.assign(Error('busy'),{code:'DATABASE_BUSY'})},true),/busy/);assert.equal(retries,2);
 retries=0;await assert.rejects(()=>loadTranslationSelection({id:'paper-a'},async()=>{retries++;throw Object.assign(Error('denied'),{status:403})},true),/denied/);assert.equal(retries,1);
 console.log('PASS whole-paper selection, primary source, missing/ambiguous PDF, stale block reset, size/range/duplicate and aggregate limits; model calls=0.');
}finally{fs.rmSync(dir,{recursive:true,force:true})}
