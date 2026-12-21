import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {PDFDocument,StandardFonts} from 'pdf-lib';
const out=path.resolve('.sites-runtime/agent-alignment');fs.mkdirSync(out,{recursive:true});
for(const name of ['file-transfer-capabilities','agent-translation-layout','pdf-flow-layout','translation-contracts','facsimile-page','pdf-parallel-layout','pdf-reading-layout'])fs.writeFileSync(out+'/'+name+'.mjs',ts.transpileModule(fs.readFileSync('lib/'+name+'.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from ['"]\.\/([^'"]+)['"]/g,"from './$1.mjs'"));
const {agentSourcePage,safeAgentRegions}=await import(out+'/agent-translation-layout.mjs');
const {renderFacsimilePage}=await import(out+'/facsimile-page.mjs');
const {translationLayout}=await import(out+'/translation-contracts.mjs');
const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs'),require=createRequire(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs')),{createCanvas}=require('@napi-rs/canvas');
const source=await PDFDocument.create(),font=await source.embedFont(StandardFonts.TimesRoman),page=source.addPage([612,792]);
for(let p=0;p<4;p++)for(let line=0;line<4;line++)page.drawText(`Paragraph ${p+1}, line ${line+1}: memory systems store facts and support scientific reasoning.`,{x:60+(line===0?12:0),y:720-p*130-line*18,font,size:11});
const list=source.addPage([612,792]);for(let item=0;item<3;item++)for(let line=0;line<2;line++)list.drawText((line===0?'• ':'')+`Item ${item+1} line ${line+1}: memory systems store useful context for reasoning.`,{x:line===0?70:82,y:720-(item*2+line)*18,font,size:11});
const bytes=await source.save(),doc=await pdfjs.getDocument({data:bytes,useSystemFonts:true,disableFontFace:true,standardFontDataUrl:path.resolve('public/pdfjs/standard_fonts')+'/'}).promise;
const pg=await doc.getPage(1),vp=pg.getViewport({scale:2}),content=await pg.getTextContent(),extracted=agentSourcePage(content,vp,1,2);
assert.equal(extracted.blocks.length,4,'actual paragraph gaps should create four source IDs');assert.deepEqual(extracted.blocks.map(b=>b.id),['p1-b0','p1-b1','p1-b2','p1-b3']);
assert.deepEqual(agentSourcePage(content,vp,1,2),extracted,'IDs and source text must be deterministic');
const listPage=await doc.getPage(2),listSource=agentSourcePage(await listPage.getTextContent(),listPage.getViewport({scale:2}),2,2);assert.equal(listSource.blocks.length,3,'hanging list continuation lines must remain with their bullets');assert.ok(listSource.blocks.every(b=>b.source.startsWith('•')&&b.source.includes('line 2')));
const segments=extracted.blocks.map((b,ordinal)=>({ordinal,state:'DONE',revision:1,data:{blocks:[{...b,zh:'测试译文 '+(ordinal+1),explanation:''}]}}));
const rendered=await renderFacsimilePage(doc,1,segments,extracted.layout,true,{canvasFactory:()=>createCanvas(1,1)});
assert.equal(rendered.plan.parts.length,4);assert.deepEqual(rendered.plan.parts.flatMap(p=>p.blockIndexes),[0,1,2,3]);
// Reconstruct source pixels from every displayed partition; no crop or overlap.
const reconstructed=createCanvas(vp.width,vp.height),ctx=reconstructed.getContext('2d');
for(const p of rendered.plan.parts){const x=p.left,y=p.top*2,w=p.right-p.left,h=(p.bottom-p.top)*2;ctx.drawImage(rendered.surface,x,y,w,h,x,y,w,h)}
assert.deepEqual(ctx.getImageData(0,0,vp.width,vp.height).data,rendered.surface.getContext('2d').getImageData(0,0,vp.width,vp.height).data);
fs.writeFileSync(out+'/source.png',rendered.surface.toBuffer('image/png'));
// A graphic straddling the first cut merges only its adjacent regions.
const pixels=new Uint8ClampedArray(100*100*4).fill(255),regions=[{x:0,y:0,width:100,height:30,ordinals:[0]},{x:0,y:30,width:100,height:30,ordinals:[1]},{x:0,y:60,width:100,height:40,ordinals:[2]}];
for(let y=24;y<35;y++)for(let x=40;x<50;x++){const at=(y*100+x)*4;pixels[at]=pixels[at+1]=pixels[at+2]=0}
const safe=safeAgentRegions(regions,pixels,100,100);assert.equal(safe.length,2);assert.deepEqual(safe[0].ordinals,[0,1]);assert.deepEqual(safe[1],regions[2]);translationLayout.parse({page:1,width:100,height:100,scale:1,regions:safe});
// Reuse the synthetic two-page source so no third-party article is bundled.
const real=doc;
const report=[];
for(const number of (process.argv[3]?process.argv[3].split(',').map(Number):[1,2])){const p=await real.getPage(number),v=p.getViewport({scale:2}),c=await p.getTextContent(),e=agentSourcePage(c,v,number,2),s=e.blocks.map((b,ordinal)=>({ordinal,state:'DONE',revision:1,data:{blocks:[{...b,zh:'对应译文 '+ordinal,explanation:''}]}})),r=await renderFacsimilePage(real,number,s,e.layout,true,{canvasFactory:()=>createCanvas(1,1)});
 assert.deepEqual([...r.plan.parts.flatMap(p=>p.blockIndexes)].sort((a,b)=>a-b),s.map((_,i)=>i));
 const reconstructed=createCanvas(r.surface.width,r.surface.height),rc=reconstructed.getContext('2d');for(const q of r.plan.parts){const x=q.left,y=q.top*2,w=q.right-q.left,h=(q.bottom-q.top)*2;rc.drawImage(r.surface,x,y,w,h,x,y,w,h)}
 assert.deepEqual(rc.getImageData(0,0,r.surface.width,r.surface.height).data,r.surface.getContext('2d').getImageData(0,0,r.surface.width,r.surface.height).data);
 report.push({page:number,source_blocks:e.blocks.length,display_regions:r.plan.parts.length});
}
await doc.loadingTask.destroy();fs.writeFileSync(out+'/report.json',JSON.stringify(report,null,2));console.log('PASS deterministic paragraph IDs; four paragraphs interleaved; graphic-crossing cuts merge; synthetic PDF pixels and all translations preserved',JSON.stringify(report));
