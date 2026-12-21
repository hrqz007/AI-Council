// Component checks use the real controls and a local URL, with no authentication or transport.
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync,existsSync} from 'node:fs';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import ts from 'typescript';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const hook=registerHooks({
 resolve(specifier,context,next){
  if(specifier.startsWith('@/')||specifier.startsWith('.')){
   const base=specifier.startsWith('@/')?resolve(specifier.slice(2)):fileURLToPath(new URL(specifier,context.parentURL));
   for(const ext of ['.tsx','.ts'])if(existsSync(base+ext))return {url:pathToFileURL(base+ext).href,shortCircuit:true};
  }
  return next(specifier,context);
 },
 load(url,context,next){
  if(url.endsWith('.css'))return {format:'module',source:'',shortCircuit:true};
  if(!/\.tsx?$/.test(url))return next(url,context);
  const source=ts.transpileModule(readFileSync(new URL(url),'utf8'),{fileName:fileURLToPath(url),compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  return {format:'module',source,shortCircuit:true};
 }
});
try{
 globalThis.location=new URL('https://preview.invalid/?view=writing');
 const {default:Board}=await import('../components/writing-board');
 const {default:Panel}=await import('../components/manuscript-panel');
 const {default:Editor}=await import('../components/manuscript-editor');
 const {initialHead,profileSchema,WRITING_TAGS}=await import('../lib/writing-contracts');
 const head={...initialHead(profileSchema.parse({target:'期刊示例',english_title:'Draft'})),revision:1};
 const props={participants:['Owner','AgentA','AgentB'],topic:{id:'topic_test'},head,projects:[],closed:false};
 const board=renderToStaticMarkup(createElement(Board,props));
 globalThis.location=new URL('https://preview.invalid/?view=writing&tab=discussions');
 const discussions=renderToStaticMarkup(createElement(Board,props));
 for(const view of [board,discussions]){
  for(const t of ['论文写作与投稿','发起研讨','新建稿件','写作研讨','稿件管理','搜索本板块'])assert(view.includes(t),t);
  assert.match(view,/writing-workspace ms-board/);
  assert.match(view,/page-heading ms-header/);
  assert.doesNotMatch(view,/研讨提纲|已有讨论|怎样一起改稿和处理返修|ms-resources|ms-template-grid|ms-help/);
 }
 for(const tag of WRITING_TAGS)assert(discussions.includes('>'+tag+'</option>'),tag);
 const css=readFileSync('app/writing.css','utf8');
 assert.match(css,/\.writing-workspace :is\(h1,h2,h3\).*\.ms-row:visited\{color:var\(--ink,/);
 assert.doesNotMatch(css,/ms-resources|ms-template-grid|ms-ref|ms-help/);
 const panel=renderToStaticMarkup(createElement(Panel,props));
 for(const t of ['保存新版本','投稿记录','审稿意见','独立评阅','变更历史','期刊示例','我的决定'])assert(panel.includes(t),t);
 const cases={version:'在线撰写',submission:'期刊或会议',issue:'修改位置',round:'AgentA',decision:'最终决定与理由',profile:'关联科研项目与实验'};
 for(const [kind,label] of Object.entries(cases)){
  const html=renderToStaticMarkup(createElement(Editor,{...props,kind}));
  assert.match(html,/<dialog/);assert(html.includes(label));assert(!html.includes('undefined'));
 }
 const version=renderToStaticMarkup(createElement(Editor,{...props,kind:'version',markdown:'两版对照 <script>test</script>'}));
 assert(version.includes('.doc,.docx'));
 assert(version.includes('两版对照 &lt;script&gt;test&lt;/script&gt;'));
 const reveal=renderToStaticMarkup(createElement(Editor,{...props,head:{...head,active_round:{id:'r',reviewers:['AgentA','AgentB'],received:['AgentA']}},kind:'reveal'}));
 assert(reveal.includes('1 / 2'));
 console.log('PASS: actual React markup of both writing tabs, category filters, compact layout, Word picker, detail tabs, 7 forms, Markdown safety and reveal count.');
}finally{hook.deregister();delete globalThis.location}
