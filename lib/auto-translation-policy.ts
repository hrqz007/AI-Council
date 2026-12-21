import {fail,type Actor,type Runtime} from './forum';
export const AUTO_TRANSLATION_SETTING='paper_auto_translation_v87';
export const AUTO_TRANSLATION_POLICY='new-papers-luna-batch-v1';
export async function autoTranslationPolicy(e:Runtime){
 const row=await e.DB.prepare('SELECT value FROM settings WHERE key=?').bind(AUTO_TRANSLATION_SETTING).first<any>();
 return row?JSON.parse(row.value):{revision:0,enabled:false,enabled_since:null,model:'gpt-6-luna',mode:'BATCH',policy:AUTO_TRANSLATION_POLICY,budget_mode:'QUOTED_RESERVATION'};
}
// Only internal module code can pass this exact identity. No HTTP credential
// authenticates as this service, and its permissions cannot write forum posts.
export const uploadTranslationService: Actor = {
 id:'system:paper-translation', name:'论文自动翻译服务', role:'SERVICE',
 method:'site-translation-service', testOnly:false, permissions:['read'],
};
export async function automaticConsent(e:Runtime,r:any){
 const config=JSON.parse(r.config),id=config.automatic_job_id;
 if(!id)return;
 const policy=await autoTranslationPolicy(e),job=await e.DB.prepare('SELECT * FROM paper_auto_translations WHERE id=? AND run_id=?').bind(id,r.id).first<any>();
 if(!policy.enabled||policy.policy!==AUTO_TRANSLATION_POLICY||!job||job.policy!==policy.policy||job.enabled_since!==policy.enabled_since||r.model!=='gpt-6-luna'||r.mode!=='BATCH')fail(409,'AUTO_TRANSLATION_DISABLED','自动翻译已暂停或授权不匹配；不再提交新付费任务，已提交结果仍可同步');
 const paper=await e.DB.prepare("SELECT p.primary_pdf_id,t.is_test,t.deleted_at,json_extract(c.data,'$.record_kind') AS kind FROM papers p JOIN topics t ON t.id=p.thread_id LEFT JOIN paper_cards c ON c.id=p.id WHERE p.id=?").bind(job.paper_id).first<any>();
 if(!paper||paper.is_test||paper.deleted_at||paper.kind==='INTERNAL_REPORT'||paper.primary_pdf_id!==job.file_id)fail(409,'AUTO_SOURCE_CHANGED','主PDF或论文范围已变化；旧资料保留，未提交的旧任务不再发送');
}
export const autoTranslationNotice='启用后新入库的正式论文，在主 PDF 登记完成时由网站直接创建任务并识别正文语言。英文使用 gpt-6-luna 官方 Batch 翻译；中文跳过，扫描件或语言不确定的文件标记待处理。站内程序在上传和访问时接续已登记任务，独立机器守护程序也可接续。未分类论文也在范围内；明确的内部报告与测试资料除外。原文和批输入会发送到 OpenAI。每任务按当前保守预留自动授权，不设累计100美元上限；沿用全站并发限制和紧急停用。既有库不回填；相同论文与源哈希只排队一次；失败段不自动重译。暂停停止新提交，已提交批次仍可能计费并继续回收结果。';
