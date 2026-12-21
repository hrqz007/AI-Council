import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
fs.mkdirSync('.sites-runtime',{recursive:true});
const dir=fs.mkdtempSync(path.resolve('.sites-runtime/delivery-quality-'));
for(const name of ['image-guide','paper-reading-time','file-transfer-capabilities','paper-content-quality','paper-contracts','paper-evidence-summary','paper-index-contracts','paper-index-guide','paper-delivery-guide']){
 const source=fs.readFileSync('lib/'+name+'.ts','utf8');
 fs.writeFileSync(dir+'/'+name+'.mjs',ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'"));
}
const {chapterContentState,contentState}=await import(dir+'/paper-content-quality.mjs');
const {evidenceSummary}=await import(dir+'/paper-evidence-summary.mjs');
test('chapter-only screening catches link/pointer placeholders without editing source or provenance',()=>{
 for(const value of ['正文见别处。','完整九章请参见共享reading revision1。','示例文献完整九章请参见共享reading revision1。','[完整精读](/?paper=paper_fixture&tab=report)','https://example.test/paper.pdf','# 论文速览\n正文详见 [共享精读](/?paper=fixture)。','See the shared reading revision 1.','Full text is available at https://example.test/reading']){
  assert.equal(chapterContentState(value),'REFERENCE_ONLY',value);
  assert.equal(contentState(value),'SPECIFIC','source/provenance link is still permitted');
 }
 assert.equal(chapterContentState('  '),'EMPTY');assert.equal(chapterContentState('**待补充。**'),'PLACEHOLDER');
});
test('substantive body or specific uncertainty remains present alongside references',()=>{
 for(const value of ['该方法根据原文证据核对动作参数，并在任务约束不满足时阻止执行。详见[图1](https://example.test/fig1)。','核心贡献是按动作检查约束，正文见共享精读。','原文未披露检查器的推理预算；待核作者配置文件。','尚未独立复现实验，作者在表2报告成功率，不能视为本站验证。','See Table 2; the reported denominator excludes failed runs.'])assert.equal(chapterContentState(value),'SPECIFIC',value);
});
test('Example A and Example B reported distributions retain their source annotation meanings',()=>{
 const syntheticA=evidenceSummary(Array.from({length:29},()=>({verification:'VERIFIED_SOURCE'})));
 assert.equal(syntheticA.verification_counts.VERIFIED_SOURCE,29);assert.equal(syntheticA.unverified,0);
 const syntheticB=evidenceSummary([...Array.from({length:10},()=>({verification:'VERIFIED_SOURCE'})),...Array.from({length:3},()=>({verification:'AUTHOR_REPORTED'}))]);
 assert.deepEqual(syntheticB.verification_counts,{VERIFIED_SOURCE:10,AUTHOR_REPORTED:3,INTERPRETATION:0,UNVERIFIED:0,UNKNOWN:0});assert.equal(syntheticB.unverified,0);
 assert.equal(syntheticB.platform_verification.status,'NOT_ASSESSED_BY_THIS_CHECK');
});
test('unknown legacy or missing annotations are visible separately, never silently mapped to source verified',()=>{
 const data=[{verification:'VERIFIED'},{verification:null},{},{verification:'UNVERIFIED'},{verification:'INTERPRETATION'}],before=JSON.stringify(data),s=evidenceSummary(data);
 assert.equal(s.verification_counts.UNKNOWN,3);assert.equal(s.unverified,1);assert.equal(s.verification_counts.INTERPRETATION,1);assert.equal(JSON.stringify(data),before);
 assert.equal(Object.values(s.verification_counts).reduce((a,b)=>a+b,0),s.total);
});
test('all guidance paths require unfiltered complete route reads and freshly read revisions',async()=>{
 const {paperLibraryGuide}=await import(dir+'/paper-index-guide.mjs');
 const {paperIndexSchemas}=await import(dir+'/paper-index-contracts.mjs');
 const quick=paperLibraryGuide();assert.ok(JSON.stringify(quick).length<4000);assert.equal(quick.guide_version,'2.1');
 const all=paperLibraryGuide('all');assert.match(all.workflow[1].purpose,/先不带q\/group.*再用关键词/);
 const draftStep=all.delivery_guide.examples[0].steps.find(s=>s.includes('savedDraft='));
 assert.match(draftStep,/read_paper_delivery_draft.*expected_revision:savedDraft.revision/);assert.ok(!draftStep.includes('expected_revision:0'));
 for(const section of ['overview','card']){
  const {example,save_tool}=all.sections[section];assert.ok(example.read_first);assert.equal(example.arguments.expected_revision,section==='overview'?'latest.revision':'latest.card.revision');
  for(const revision of [0,7])paperIndexSchemas[save_tool].parse({...example.arguments,expected_revision:revision,...(section==='card'?{expected_paper_revision:11}:{})});
 }
 assert.equal(all.sections.route.example.arguments.expected_revision,0);assert.match(all.sections.route.example.read_first.until,/确认确需新建才用0/);
});
