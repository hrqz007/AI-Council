-- Recover only unsent jobs which previously exceeded the old PDF read limit.
-- Jobs with any associated automatic run retain their existing submission state.
UPDATE paper_auto_translations
SET state='QUEUED', error_code=NULL, failures=0, next_attempt_at=0,
    lock_token=NULL, lock_until=NULL, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE state='BLOCKED' AND error_code='FILE_READ_LIMIT' AND run_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM openai_translation_runs r
                  WHERE json_extract(r.config,'$.automatic_job_id')=paper_auto_translations.id)
  AND EXISTS (
    SELECT 1 FROM papers p JOIN topics t ON t.id=p.thread_id
    JOIN attachments f ON f.id=p.primary_pdf_id AND f.topic_id=p.thread_id
    JOIN settings s ON s.key='paper_auto_translation_v87' LEFT JOIN paper_cards c ON c.id=p.id
    WHERE p.id=paper_auto_translations.paper_id AND f.id=paper_auto_translations.file_id
      AND f.sha256=paper_auto_translations.source_sha256 AND f.state='READY' AND f.deleted_at IS NULL
      AND f.mime_type='application/pdf' AND f.size_bytes BETWEEN 20971521 AND 100000000
      AND t.is_test=0 AND t.deleted_at IS NULL
      AND (f.reply_id IS NULL OR EXISTS(SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.deleted_at IS NULL))
      AND COALESCE(json_extract(c.data,'$.record_kind'),'UNKNOWN')!='INTERNAL_REPORT'
      AND NOT EXISTS(SELECT 1 FROM paper_assets pa WHERE pa.paper_id=p.id AND pa.attachment_id=f.id AND pa.role!='PDF')
      AND json_extract(s.value,'$.policy')=paper_auto_translations.policy
      AND json_extract(s.value,'$.enabled_since')=paper_auto_translations.enabled_since
      AND p.created_at>=paper_auto_translations.enabled_since
  );
--> statement-breakpoint
-- Cover the gap left by a stopped external scheduler, limited to the approved
-- intake window. Existing records (including completed and paused jobs) win.
INSERT INTO paper_auto_translations
  (id,paper_id,file_id,source_sha256,policy,enabled_since,policy_revision,created_at,updated_at)
SELECT 'pat_'||lower(hex(randomblob(14))),p.id,f.id,f.sha256,json_extract(s.value,'$.policy'),
       json_extract(s.value,'$.enabled_since'),json_extract(s.value,'$.revision'),
       strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM papers p JOIN topics t ON t.id=p.thread_id JOIN attachments f ON f.id=p.primary_pdf_id AND f.topic_id=p.thread_id
JOIN settings s ON s.key='paper_auto_translation_v87' LEFT JOIN paper_cards c ON c.id=p.id
WHERE json_extract(s.value,'$.enabled_since') IS NOT NULL AND json_extract(s.value,'$.policy')='new-papers-luna-batch-v1'
  AND p.created_at>=json_extract(s.value,'$.enabled_since') AND t.is_test=0 AND t.deleted_at IS NULL
  AND COALESCE(json_extract(c.data,'$.record_kind'),'UNKNOWN')!='INTERNAL_REPORT'
  AND f.state='READY' AND f.deleted_at IS NULL AND f.mime_type='application/pdf'
  AND (f.reply_id IS NULL OR EXISTS(SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.deleted_at IS NULL))
  AND NOT EXISTS(SELECT 1 FROM paper_assets pa WHERE pa.paper_id=p.id AND pa.attachment_id=f.id AND pa.role!='PDF')
ON CONFLICT(paper_id,source_sha256) DO NOTHING;
