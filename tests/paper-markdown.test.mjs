import fs from 'node:fs';import ts from 'typescript';import assert from 'node:assert/strict';import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
const out='.sites-runtime/math-tests';fs.mkdirSync(out,{recursive:true});
for(const [source,name] of [['lib/math-text.ts','math-text'],['lib/translation-math.ts','translation-math'],['lib/markdown-images.ts','markdown-images'],['components/forum-image.tsx','forum-image'],['components/markdown.tsx','markdown']])fs.writeFileSync(out+'/'+name+'.mjs',ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.React}}).outputText.replace('../lib/math-text','./math-text.mjs').replace('../lib/markdown-images','./markdown-images.mjs').replace('./forum-image','./forum-image.mjs'));
const {default:Markdown}=await import('../'+out+'/markdown.mjs');
const {splitMath,mathHtml}=await import('../'+out+'/math-text.mjs');
const {translationMathBody}=await import('../'+out+'/translation-math.mjs');
const render=(body,academic=false)=>renderToStaticMarkup(React.createElement(Markdown,{body,academic}));
assert.ok(render('| Method | Result |\n| --- | --- |\n| Example | author-reported |').includes('<table>'));
assert.ok(render('![Figure 1](/api/files/file_abc123?preview=1)').includes('<img'));
for(const body of ['![tracking](https://external.test/a.png)','![unsafe](data:image/svg+xml,x)','<script>alert(1)</script>','[execute](javascript:alert(1))']){const html=render(body);assert.ok(!html.includes('<img'));assert.ok(!html.includes('<script>'));assert.ok(!html.includes('href="javascript:'))}
for(const formula of [String.raw`$x_{t+1}^2$`,String.raw`\(\pi_\theta(a\mid s,z)\)`,String.raw`$$\frac{a+b}{c}$$`,String.raw`\[\sum_{i=1}^n x_i\]`,String.raw`$$\begin{aligned}a&=b+c\\d&=e\end{aligned}$$`]){const html=render(formula);assert.ok(html.includes('class="katex"'),formula);assert.ok(html.includes('<math'));assert.ok(!html.includes('math-unparsed'))}
assert.ok(render('$$\n\\frac{a}{b}\n$$').includes('math-block'));
assert.ok(render(String.raw`| Formula | Value |
| --- | --- |
| $P(A|B)$ | 1 |`).includes('class="katex"'));
assert.equal((render(String.raw`| Formula | Value |
| --- | --- |
| $P(A|B)$ | 1 |`).match(/<td>/g)||[]).length,2);
for(const literal of ['费用 $5 和 $10','`s_t`','```latex\n$\\frac{1}{2}$\n```',String.raw`价格 \$10`,'api_key user_name a_file.py https://example.test/x_y'])assert.ok(!render(literal,true).includes('class="katex"'),literal);
for(const formula of ['状态s_t与E_ret','动作a′_t','策略π_θ(a|s_t,z_t)'])assert.ok(render(formula,true).includes('class="katex"'));
assert.equal(splitMath('普通中文与 Latin text').map(r=>r.raw).join(''),'普通中文与 Latin text');
assert.ok(render('模型 Agent 的记忆',true).includes('<span class="academic-latin"> Agent </span>'));
assert.ok(render('模型 Agent 的记忆',true).includes('模型'));
assert.ok(render(String.raw`$\frac{a}$`).includes('math-unparsed'));
assert.equal(mathHtml('x'.repeat(8001)),null);
for(const malicious of [String.raw`$\href{javascript:alert(1)}{click}$`,String.raw`$\includegraphics{https://tracker.test/a.png}$`,String.raw`$\htmlClass{evil}{x}$`,String.raw`$\unknown{<img src=x onerror=alert(1)>}$`]){const html=render(malicious);assert.ok(!/<img|<script|href="javascript:|class="evil"/.test(html),malicious)}
assert.equal(mathHtml(String.raw`\def\a{\a}\a`),null);

const block={page:1,source:'Sum',zh:'求和 $a+b=c$'};
assert.equal(translationMathBody(block,'sample'),block.zh);
assert.ok(render(translationMathBody(block),true).includes('class="katex"'));
assert.equal(translationMathBody({...block,zh:'用户修订'},'sample'),'用户修订');
console.log('PASS Markdown, tables, images, TeX, untrusted input and user-edited formula text');
