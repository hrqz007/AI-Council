// Server-render the real attachment/reply components; this is not a browser interaction test.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const directory=fs.mkdtempSync(path.resolve('.sites-runtime/attachment-render-'));
fs.writeFileSync(directory+'/ui.mjs',`import React from 'react';
export const ReplyEditor=()=>null,RevisionHistory=()=>null,DeleteAction=()=>null;
export const Identity=({row})=>React.createElement('span',null,row.attribution);
export const date=value=>value;
export default ({body})=>React.createElement('p',null,body);`);
fs.writeFileSync(directory+'/editor.mjs','export default ()=>null;');
fs.writeFileSync(directory+'/client.mjs',"export const date=value=>value;export const api=()=>{throw Error('Server rendering must not issue requests')};");
for(const name of ['attachments','reply-card','forum-image','markdown-images','attachment-formats']){
 let source=ts.transpileModule(fs.readFileSync(['markdown-images','attachment-formats'].includes(name)?'lib/'+name+'.ts':'components/'+name+'.tsx','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 source=source.replaceAll("'@/lib/forum-client'","'./client.mjs'").replaceAll("'./attachment-editor'","'./editor.mjs'").replaceAll("'./content-editor'","'./ui.mjs'").replaceAll("'./admin-action'","'./ui.mjs'").replaceAll("'./forum'","'./ui.mjs'").replaceAll("'./markdown'","'./ui.mjs'").replaceAll("'./attachments'","'./attachments.mjs'");
 source=source.replaceAll("'../lib/attachment-formats'","'./attachment-formats.mjs'").replaceAll("'./forum-image'","'./forum-image.mjs'").replaceAll("'../lib/markdown-images'","'./markdown-images.mjs'");
 fs.writeFileSync(directory+'/'+name+'.mjs',source);
}
const {UploadPicker}=await import(directory+'/attachments.mjs');
const picker=renderToStaticMarkup(React.createElement(UploadPicker,{queue:{items:[]}}));
const formats=picker.match(/aria-label="选择附件"[^>]*accept="([^"]+)"/)[1].split(',');
for(const ext of ['.doc','.docx','.pdf','.zip','.png'])assert(formats.includes(ext),ext);
assert(!formats.includes('.exe'));
const {default:ReplyCard}=await import(directory+'/reply-card.mjs');
const file={id:'file_message_one',topic_id:'topic_test',reply_id:'reply_one',filename:'课堂练习.pdf',size_bytes:1024,mime_type:'application/pdf',sha256:'a'.repeat(64),created_at:'2026-10-16',metadata_revision:1};
const props={number:1,row:{id:'reply_one',topic_id:'topic_test',attribution:'Owner',body:'第一条留言的正文',created_at:'2026-10-16'},files:[file],filePage:{total:9,next_offset:1},highlight:false,canReply:false,canManage:false,onQuote(){},onLocate(){},onNotice(){},onDeleted(){}};
const first=renderToStaticMarkup(React.createElement(ReplyCard,props));
const second=renderToStaticMarkup(React.createElement(ReplyCard,{...props,number:2,row:{...props.row,id:'reply_two',body:'第二条留言'},files:[],filePage:{total:0,next_offset:null}}));
assert.ok(first.indexOf('第一条留言的正文')<first.indexOf('data-file-id="file_message_one"'));
assert.match(first,/本条留言的附件/);assert.match(first,/展开更多附件/);assert.match(first,/href="\/api\/files\/file_message_one"/);
assert.match(first,/<details class="file-details">/);assert.doesNotMatch(first,/<details class="file-details" open/);
assert.ok(!second.includes('file_message_one'));assert.ok(!second.includes('post-attachments'));
const supplement=renderToStaticMarkup(React.createElement(ReplyCard,{...props,files:[],filePage:{total:0,next_offset:null},canReply:true,canManage:true}));
assert.match(supplement,/给这条留言补充附件/);
console.log('PASS actual reply markup keeps its own files after its body, exposes download/more, folds metadata, and offers scoped uploads');
for(const mime of ['image/png','image/jpeg']){
 const picture=renderToStaticMarkup(React.createElement(ReplyCard,{...props,files:[{...file,id:'file_image_one',filename:mime==='image/png'?'原理图.png':'原理图.jpg',mime_type:mime,description:'输入、处理与结果'}]}));
 assert.match(picture,/<img[^>]+src="\/api\/files\/file_image_one\?preview=1"/);
 assert.match(picture,/放大图片：输入、处理与结果/);assert.match(picture,/复制正文插图/);
 assert.ok(picture.indexOf('第一条留言的正文')<picture.indexOf('file_image_one'));
 assert.match(picture,/loading="lazy"/);assert.match(picture,/referrerPolicy="no-referrer"/i);
}
assert.doesNotMatch(first,/<img/);assert.doesNotMatch(second,/file_image_one/);
assert.match(supplement,/选择图片/);
console.log('PASS existing PNG/JPEG reply attachments display inline with caption, lazy loading and enlargement; PDF remains a file and reply scopes stay separate');
