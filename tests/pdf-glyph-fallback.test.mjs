// Real PDF regression for a synthetic equation.
// DOM geometry is simulated; the PDF writer, embedded fonts and glyph programs
// are real. This does not claim a browser capture/download end-to-end test.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import fontkit from '@pdf-lib/fontkit';
import {PDFDocument} from 'pdf-lib';
const out=path.resolve('.sites-runtime/pdf-glyph-fallback');fs.mkdirSync(out,{recursive:true});
for(const name of ['document-fonts','document-font-selection','vector-text','facsimile-pdf'])fs.writeFileSync(out+'/'+name+'.mjs',ts.transpileModule(fs.readFileSync('lib/'+name+'.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,"from '$1.mjs'"));
const {captureVectorText}=await import(out+'/vector-text.mjs');
const {createFacsimilePdf}=await import(out+'/facsimile-pdf.mjs');
const bytes={song:fs.readFileSync('public/document-fonts/NotoSerifSC-Regular.ttf'),times:fs.readFileSync('public/document-fonts/Tinos-Regular.ttf'),math:fs.readFileSync('public/document-fonts/STIXTwoMath-Regular.ttf')};
const actual=Object.fromEntries(Object.entries(bytes).map(([key,data])=>[key,fontkit.create(data)]));
assert.equal(actual.song.hasGlyphForCodePoint(0x1d62),false);assert.equal(actual.times.hasGlyphForCodePoint(0x1d62),true);
globalThis.FontFace=class{async load(){return this}};globalThis.document={fonts:{add(){}}};globalThis.fetch=async url=>new Response(fs.readFileSync('public'+String(url).split('?')[0]));
const original=await PDFDocument.create();original.addPage([595.28,300]);
const writer=await createFacsimilePdf('Example equation (3) glyph regression',await original.save());
for(const ch of 'ᵢ₁₂ₜₓₙⱼℳℝ')assert.equal(writer.selectFont(ch,'song'),'times');
assert.equal(writer.selectFont('中文','times'),'song');assert.equal(writer.selectFont('μ','times-italic'),'times-italic');assert.equal(writer.selectFont('i\u0301','times'),'times');
assert.equal(writer.selectFont('\u0378','song'),null);
assert.equal(writer.selectFont('𮠀','song'),null);
for(const ch of '∗𝐀𝒲𝑥𝛼')assert.equal(writer.selectFont(ch,'song'),'math');
assert.equal(actual.times.hasGlyphForCodePoint(0x2217),false);
assert.equal(actual.song.hasGlyphForCodePoint(0x2217),false);
const fixture='表格 . 添加( sᵢ, μᵢ, W<ᵢ ) → W≤ᵢ . (3)';
const superscripts='下标：s₁ s₂ sₜ x₀ xₙ xₓ ⱼ；上标：x² x³；符号：ℝ ℳ ≤ ≥ ∑ ∫';
let nodes=[],rangeNode,start,end,hidden=[];
function makeLine(text,baseline){
 let x=24;
 // Same academic-Latin partition as the reader; scripts remain outside spans.
 for(const part of text.split(/([\u0020-\u024f\u0370-\u03ff]+)/g).filter(Boolean)){
  const latin=/^[\u0020-\u024f\u0370-\u03ff]+$/.test(part),preferred=latin?'times':'song',size=latin?20:17;
  const positions=new Map();let index=0;
  for(const {segment:c,index:at} of new Intl.Segmenter('en',{granularity:'grapheme'}).segment(part)){const key=writer.selectFont(c,preferred),f=actual[key],width=f?f.layout(c).glyphs.reduce((n,g)=>n+g.advanceWidth,0)/f.unitsPerEm*size:size;positions.set(at,{left:x+10,top:baseline-20+10,width,height:25});index+=c.length;x+=width;}
  const node={data:part,positions,preferred,parentElement:{closest(selector){return selector==='.facsimile-translation'?{}:null},getClientRects(){return [{}]},style:{fontFamily:latin?'"Owner Times", "Owner Song", "Owner Math", serif':'"Owner Song", "Owner Times", "Owner Math", serif',fontWeight:'400',fontStyle:'normal',fontSize:size+'px',color:'rgb(0,0,0)',textShadow:'none',visibility:'visible',display:'inline'}},replaceWith(span){hidden.push({text:this.data,span})}};nodes.push(node);
 }
}
makeLine(fixture,55);makeLine(superscripts,100);makeLine('中文译文清晰可选中。README 与 Baseline 保持原字形。',145);
makeLine('作者∗ 项目负责人；数学字符：∗ 𝐀 𝒲 𝑥 𝛼',190);
globalThis.NodeFilter={SHOW_TEXT:4};globalThis.getComputedStyle=el=>el.style;
Object.assign(document,{createTreeWalker(){let index=0;return {currentNode:null,nextNode(){this.currentNode=nodes[index++];return !!this.currentNode}}},createElement(tag){return tag==='canvas'?{getContext:()=>({measureText:()=>({fontBoundingBoxAscent:20,fontBoundingBoxDescent:5})})}:{style:{},children:[],appendChild(child){this.children.push(child)}}},createTextNode(text){return {data:text}},createRange(){return {setStart(n,i){rangeNode=n;start=i},setEnd(n,i){end=i},getBoundingClientRect(){return rangeNode.positions.get(start)}}}});
const sheet={getBoundingClientRect:()=>({top:10,left:10})};
const glyphs=captureVectorText(sheet,writer.selectFont);assert.equal(hidden.length,nodes.filter(n=>n.data.trim()).length);
assert.equal(glyphs.filter(g=>g.text==='ᵢ').length,4);assert.ok(glyphs.filter(g=>g.text==='ᵢ').every(g=>g.font==='times'&&g.baseline===55&&g.size===17));assert.ok(glyphs.filter(g=>'记忆器写入'.includes(g.text)).every(g=>g.font==='song'));
assert.ok(glyphs.every(g=>Number.isFinite(g.x)&&Number.isFinite(g.baseline)));
assert.equal(glyphs.filter(g=>g.font==='math').length,6);
// Generate the reported faulty path too: script text incorrectly forced to Song.
const before=await PDFDocument.create();before.registerFontkit(fontkit);const oldFonts={song:await before.embedFont(bytes.song),times:await before.embedFont(bytes.times)},page=before.addPage([595.28,240]);
for(const g of glyphs){const font=/^[\u0020-\u024f\u0370-\u03ff]+$/.test(g.text)?'times':'song';page.drawText(g.text,{x:g.x,y:240-g.baseline,size:g.size,font:oldFonts[font]});}
fs.writeFileSync(out+'/before.pdf',await before.save());
// 1px white PNG background; vector text remains independently readable.
const white=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==','base64');
// Match the square background aspect ratio without resampling any text.
await writer.append(white,595.28,595.28,{pageNumber:1,transform:[1,0,0,-1,0,595.28],slices:[]},glyphs);
fs.writeFileSync(out+'/after.pdf',await writer.finish(1));
fs.writeFileSync(out+'/fixture.json',JSON.stringify({fixture,superscripts,glyphs},null,2));
// A character outside all bundled fonts must remain visible without rasterizing
// its neighbours, losing surrogate pairs, duplicating glyphs, or throwing.
nodes=[];hidden=[];makeLine('中文𮠀∗𝐀测试',55);const fallbacks=[];
const mixed=captureVectorText(sheet,writer.selectFont,text=>fallbacks.push(text));
assert.deepEqual(fallbacks,['𮠀']);assert.equal(mixed.map(g=>g.text).join(''),'中文∗𝐀测试');
const wrapper=hidden[0].span;assert.equal(wrapper.style.color,'transparent');
assert.equal(wrapper.children.map(c=>c.data??c.textContent).join(''),'中文𮠀∗𝐀测试');
const visible=wrapper.children.filter(c=>c.style?.color==='rgb(0,0,0)');
assert.equal(visible.length,1);assert.equal(visible[0].textContent,'𮠀');
// Unknown combining sequences are preserved as a complete grapheme too.
nodes=[];hidden=[];makeLine('𮠀\u0301中文',55);const combining=[];
const rest=captureVectorText(sheet,writer.selectFont,text=>combining.push(text));
assert.deepEqual(combining,['𮠀\u0301']);assert.equal(rest.map(g=>g.text).join(''),'中文');
console.log('PASS real-font coverage (subscripts, ∗, 𝐀, 𝒲, 𝑥, 𝛼), DOM capture coordinates, selective visible fallback, surrogate/combining preservation, and real before/after PDFs.');
