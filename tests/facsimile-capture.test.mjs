// Regression for the screenshot's blank left strip and cropped right column.
// Exercise html-to-image's actual final style application, without claiming
// that this Node contract test is a browser visual/end-to-end test.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {createRequire} from 'node:module';
const out='.sites-runtime/capture-tests';fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(out+'/facsimile-capture.mjs',ts.transpileModule(fs.readFileSync('lib/facsimile-capture.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
const {facsimileCaptureFrame}=await import('../'+out+'/facsimile-capture.mjs');
const require=createRequire(import.meta.url),{applyStyle}=require('html-to-image/lib/apply-style.js');
let checked=0;
for(const zoom of [1,1.25,1.5])for(const margin of [0,79,160]){
 const width=1000.375*zoom,height=2410.25*zoom,metrics={width,height,clientWidth:Math.round(width-2),clientHeight:Math.round(height-2),scrollWidth:Math.round(width-2),scrollHeight:Math.round(height-2)};
 const computed={width:width+'px',height:height+'px',marginLeft:margin+'px',marginRight:margin+'px',paddingLeft:'80px',paddingRight:'80px',boxSizing:'border-box'};
 const old={style:{...computed}};applyStyle(old,{width:Math.ceil(width),height:Math.ceil(height)});
 if(margin>0)assert.ok(parseFloat(old.style.marginLeft)+parseFloat(old.style.width)>Math.ceil(width),'old capture moves the right edge past its viewport');
 const frame=facsimileCaptureFrame(metrics),clone={style:{...computed}};applyStyle(clone,frame);
 assert.equal(parseFloat(clone.style.marginLeft),0);
 assert.ok(parseFloat(clone.style.marginLeft)+parseFloat(clone.style.width)<=frame.width,'entire right edge is inside the SVG');
 assert.equal(parseFloat(clone.style.width),width,'fractional layout width is retained');
 assert.equal(parseFloat(clone.style.height),height);
 assert.equal(clone.style.paddingLeft,computed.paddingLeft,'paper padding is preserved');
 assert.equal(clone.style.paddingRight,computed.paddingRight);
 assert.equal(computed.marginLeft,margin+'px','visible reader style is not mutated');checked++;
}
const overflow=facsimileCaptureFrame({width:1000.375,height:2410.25,clientWidth:998,clientHeight:2408,scrollWidth:1058,scrollHeight:2458});
assert.equal(overflow.width,1061);assert.equal(overflow.height,2461);assert.equal(overflow.style.width,'1000.375px');
for(const width of [NaN,Infinity,0,-10])assert.throws(()=>facsimileCaptureFrame({width,height:100,clientWidth:98,clientHeight:98,scrollWidth:98,scrollHeight:98}));
console.log('PASS '+checked+' centered/zoomed capture regressions, old clipping reproduction, fractional widths, overflow extent and unchanged paper padding (Node style contract; not browser QA)');
