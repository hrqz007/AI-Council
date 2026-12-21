import {readingTextBlocks} from './reading-text';
export type TranslationExportFormat='markdown'|'html'|'json';
export type TranslationReadingMode='bilingual'|'chinese'|'english';
const escape=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const plain=(v:unknown)=>String(v??'').replace(/[\r\n]+/g,' ').trim();
const paragraphs=(v:unknown)=>String(v??'').split(/\n\s*\n/).filter(Boolean).map(p=>'<p>'+escape(p)+'</p>').join('');
const sourceParagraphs=(source:string,firstPage:boolean)=>readingTextBlocks(source,firstPage).map(b=>b.kind==='heading'?'<h4>'+escape(b.text)+'</h4>':b.kind==='paragraph'?'<p>'+escape(b.text)+'</p>':'<div class="source-'+b.kind+'">'+escape(b.text)+'</div>').join('');

// Pure formatting: receives one persisted DB snapshot. Never calls a model or fetches a URL.
export function translationExport(snapshot:any,format:TranslationExportFormat,mode:TranslationReadingMode){
 const {paper,job,segments,exported_at}=snapshot,m=paper.metadata,title=m.title_zh||m.title;
 const saved=segments.filter((s:any)=>s.state==='DONE'&&s.data),complete=job.state==='COMPLETED'&&saved.length===job.total_chunks;
 const coverage=`已保存 ${saved.length} / ${job.total_chunks} 段；PDF ${job.pages} 页。${job.translation_mode==='UPLOADED'?('上传译文：'+job.import_info.coverage+(job.import_info.untranslated_pages.length?' 未上传译文页：'+job.import_info.untranslated_pages.join('、')+'。':'')):complete?'已完成已提取文字层的翻译。':'部分译文，未完成段落已明确标记。'}`;
 const note='机器译文用于阅读辅助，保留最新人工更正；请结合原文核对。图内文字、扫描内容及复杂公式不保证覆盖。读取和导出已存译文不会调用翻译 API。';
 const empty=job.empty_pages.length?'没有提取到文字、未翻译的 PDF 页：'+job.empty_pages.join('、')+'。':'';
 const base=plain(title).replace(/[\x00-\x1f<>:"/\\|?*]/g,'_').slice(0,90)||'论文译文';
 const suffix=mode==='chinese'?'中文':mode==='english'?'英文原文':'中英对照';
 if(format==='json')return {filename:base+'-翻译档案.json',mime_type:'application/json;charset=utf-8',body:JSON.stringify({...snapshot,format:'owner-translation-export-v1',coverage,note},null,2)};
 if(format==='markdown'){
  const parts=[`# ${plain(title)} · ${suffix}`,plain(m.title),`作者：${(m.authors||[]).map(plain).join(' · ')}`,coverage,note,empty,`来源 PDF：${job.file_id}`,`SHA256：${job.source_sha256}`,`译文任务：${job.id} · 初始模型：${job.model} · 导出时间：${exported_at}`];
  for(const s of segments){parts.push(`## PDF 第 ${s.page} 页 · 第 ${s.ordinal+1} 段`);if(s.state!=='DONE'||!s.data){parts.push('【尚未保存译文：'+s.state+'】');continue}
   parts.push(`文稿 ID：${s.document_id} · 修订版本：${s.revision} · 更新：${s.document_updated_at} · ${s.data.license||''}`);
   for(const b of s.data.blocks){if(b.heading)parts.push('### '+plain(b.heading));if(mode!=='chinese')parts.push('#### 英文原文',b.source);if(mode!=='english')parts.push('#### 中文译文',b.zh);if(b.explanation)parts.push('#### 补充说明',b.explanation)}
   if(s.data.glossary?.length)parts.push('### 术语',...s.data.glossary.map((g:any)=>`- **${plain(g.en)}**：${plain(g.zh)}${g.note?' — '+plain(g.note):''}`));
  }return {filename:base+'-'+suffix+'.md',mime_type:'text/markdown;charset=utf-8',body:parts.filter(Boolean).join('\n\n')+'\n'};
 }
 const articles=segments.map((s:any)=>{
  const heading=`<header><h2>PDF 第 ${s.page} 页 · 第 ${s.ordinal+1} 段</h2>${s.data?'<small>修订 v'+s.revision+' · '+escape(s.document_updated_at)+'</small>':''}</header>`;
  if(s.state!=='DONE'||!s.data)return '<article>'+heading+'<p class="note">尚未保存译文：'+escape(s.state)+'</p></article>';
  const blocks=s.data.blocks.map((b:any)=>'<div class="pair">'+(mode!=='chinese'?'<section lang="en"><h3>英文原文</h3>'+sourceParagraphs(b.source,s.ordinal===0&&b.page===1)+'</section>':'')+(mode!=='english'?'<section lang="zh-CN"><h3>中文译文</h3>'+paragraphs(b.zh)+'</section>':'')+'</div>'+(b.explanation?'<aside>'+paragraphs(b.explanation)+'</aside>':'')).join('');
  const glossary=s.data.glossary?.length?'<div class="terms"><h3>专业术语</h3>'+s.data.glossary.map((g:any)=>'<p><b>'+escape(g.en)+' · '+escape(g.zh)+'</b> '+escape(g.note)+'</p>').join('')+'</div>':'';
  return '<article>'+heading+blocks+glossary+'<small>文稿 ID：'+escape(s.document_id)+'</small></article>';
 }).join('');
 const body=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escape(title)} · ${suffix}</title><style>
*{box-sizing:border-box}body{margin:0;background:#f7f6f2;color:#243b44;font:17px/1.95 system-ui,"PingFang SC","Microsoft YaHei",sans-serif}main{max-width:${'980'}px;margin:auto;padding:48px 32px}h1{font-size:30px;line-height:1.5}h2{font:600 15px/1.6 system-ui}h3,small{font:13px/1.6 system-ui;color:#5c716f}header{margin-bottom:20px}article{background:white;border:1px solid #dce4df;border-radius:10px;margin:28px 0;padding:28px}article>header{display:flex;justify-content:space-between;gap:18px;border-bottom:1px solid #e2e6e2}.pair{display:grid;grid-template-columns:minmax(0,1fr);gap:40px}.pair section{min-width:0}p{white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 1em}[lang=en]{font-family:Georgia,"Times New Roman",serif}.note,.terms,aside{font-size:14px;line-height:1.9;color:#51645e}.terms,aside{border-top:1px solid #e2e6e2;padding-top:16px;margin:24px 0}.meta{font-size:12px;overflow-wrap:anywhere}.terms p{margin:.5em 0}@media(max-width:800px){main{padding:24px 14px}.pair{grid-template-columns:1fr;gap:18px}article{padding:18px}h1{font-size:24px}}@media print{body{background:white;color:black}main{max-width:none;padding:0}article{border:0;padding:16px 0;border-radius:0}h2,h3{break-after:avoid}.pair{display:block}.pair section{margin-bottom:24px}p{orphans:3;widows:3}}@page{size:auto;margin:18mm}
.pair p{text-align:justify;text-align-last:start;white-space:normal;overflow-wrap:break-word;line-height:1.85;orphans:3;widows:3}.pair [lang=en] p{hyphens:auto;word-break:normal}.pair h4{text-align:left;font-size:1.08em;line-height:1.5;margin:1.5em 0 .8em}.source-lines{white-space:pre-wrap;text-align:left;font:14px/1.65 ui-monospace,Consolas,monospace;overflow-wrap:anywhere;margin:.7em 0}.source-frontmatter{white-space:pre-line;text-align:left;font-size:.9em;line-height:1.65;color:#5c716f;margin-bottom:1.5em}
</style></head><body><main><header><h1>${escape(title)}</h1><p>${escape(m.title)}</p><p class="note">${escape((m.authors||[]).join(' · '))}</p><p class="note">${escape(coverage)} ${escape(empty)}</p><p class="note">${escape(note)}</p><p class="meta">来源 PDF：${escape(job.file_id)}<br>SHA256：${escape(job.source_sha256)}<br>译文任务：${escape(job.id)} · ${escape(job.model)}（初始模型；后续模型见每段记录）<br>导出时间：${escape(exported_at)}</p></header>${articles}</main></body></html>`;
 return {filename:base+'-'+suffix+'.html',mime_type:'text/html;charset=utf-8',body};
}
