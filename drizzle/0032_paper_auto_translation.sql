CREATE TABLE paper_auto_translations (
 id TEXT PRIMARY KEY NOT NULL, paper_id TEXT NOT NULL REFERENCES papers(id), file_id TEXT NOT NULL REFERENCES attachments(id),
 source_sha256 TEXT NOT NULL, policy TEXT NOT NULL, enabled_since TEXT NOT NULL, policy_revision INTEGER NOT NULL,
 run_id TEXT REFERENCES openai_translation_runs(id), state TEXT NOT NULL DEFAULT 'QUEUED', error_code TEXT,
 failures INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0,
 lock_token TEXT, lock_until INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(paper_id,source_sha256)
);
--> statement-breakpoint
CREATE INDEX auto_translation_due ON paper_auto_translations(state,next_attempt_at,updated_at);
--> statement-breakpoint
CREATE INDEX auto_translation_paper ON paper_auto_translations(paper_id,created_at);
