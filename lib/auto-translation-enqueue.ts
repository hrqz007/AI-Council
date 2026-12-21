import { AUTO_TRANSLATION_POLICY, AUTO_TRANSLATION_SETTING } from './auto-translation-policy';
import { auditStatement, hash, type Actor, type Runtime } from './forum';
import { wakePaperTranslation } from './auto-translation-driver';

// These statements run in the same transaction as the source revision. If the
// revision loses a race or rolls back, no translation is created for that write.
export async function primaryTranslationStatements(
 e: Runtime, actor: Actor, paper: any, file: any, revisionId: string, writeToken: string, time: string,
) {
 const id='pat_'+(await hash(paper.id+':'+file.sha256)).slice(0,28);
 const insert=e.DB.prepare(`
  INSERT INTO paper_auto_translations
   (id,paper_id,file_id,source_sha256,policy,enabled_since,policy_revision,created_at,updated_at)
  SELECT ?,p.id,f.id,f.sha256,json_extract(s.value,'$.policy'),json_extract(s.value,'$.enabled_since'),
         json_extract(s.value,'$.revision'),?,?
  FROM papers p JOIN topics t ON t.id=p.thread_id
  JOIN attachments f ON f.id=p.primary_pdf_id AND f.topic_id=p.thread_id
  JOIN settings s ON s.key=? LEFT JOIN paper_cards c ON c.id=p.id
  WHERE p.id=? AND f.id=? AND f.sha256=? AND f.state='READY' AND f.deleted_at IS NULL
    AND f.mime_type='application/pdf' AND t.is_test=0 AND t.deleted_at IS NULL
    AND COALESCE(json_extract(c.data,'$.record_kind'),'UNKNOWN')!='INTERNAL_REPORT'
    AND json_extract(s.value,'$.enabled')=1
    AND json_extract(s.value,'$.enabled_since') IS NOT NULL AND json_extract(s.value,'$.policy')=?
    AND p.created_at>=json_extract(s.value,'$.enabled_since')
    AND EXISTS(SELECT 1 FROM content_revisions WHERE id=? AND write_token=?)
  ON CONFLICT(paper_id,source_sha256) DO NOTHING
 `).bind(id,time,time,AUTO_TRANSLATION_SETTING,paper.id,file.id,file.sha256,AUTO_TRANSLATION_POLICY,revisionId,writeToken);
 return [insert,auditStatement(e.DB,actor,'AUTO_TRANSLATION_ENQUEUED',
  JSON.stringify({job_id:id,paper_id:paper.id,file_id:file.id,source_sha256:file.sha256,trigger:'PRIMARY_PDF_READY'}),paper.thread_id,true)];
}

// A replay of the upload response can safely wake a committed job after a lost
// response. Only the current source and its original, consent-scoped job count.
export async function wakeLinkedPrimary(e: Runtime, paperId: string, fileId: string) {
 const row=await e.DB.prepare(`
  SELECT j.id,j.state,j.error_code,json_extract(s.value,'$.enabled') AS enabled
  FROM papers p JOIN attachments f ON f.id=p.primary_pdf_id JOIN settings s ON s.key=?
  JOIN paper_auto_translations j ON j.paper_id=p.id AND j.source_sha256=f.sha256
  JOIN topics t ON t.id=p.thread_id LEFT JOIN paper_cards c ON c.id=p.id
  WHERE p.id=? AND p.primary_pdf_id=? AND t.is_test=0 AND t.deleted_at IS NULL
    AND f.deleted_at IS NULL AND f.state='READY'
    AND COALESCE(json_extract(c.data,'$.record_kind'),'UNKNOWN')!='INTERNAL_REPORT'
 `).bind(AUTO_TRANSLATION_SETTING,paperId,fileId).first<{id:string;state:string;error_code:string|null;enabled:number}>();
 if(!row) return null;
 if(row.enabled) wakePaperTranslation(e,row.id);
 return {id:row.id,state:row.state,error_code:row.error_code};
}
