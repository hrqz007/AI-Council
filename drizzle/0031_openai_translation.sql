CREATE TABLE openai_translation_runs (
 id TEXT PRIMARY KEY NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), request_hash TEXT NOT NULL,
 mode TEXT NOT NULL, model TEXT NOT NULL, config TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'PREPARING', cursor INTEGER NOT NULL DEFAULT 0,
 quote_hash TEXT, quote_at TEXT, quote TEXT, budget_micro INTEGER NOT NULL DEFAULT 0, encumbered_micro INTEGER NOT NULL DEFAULT 0,
 input_file_id TEXT, output_file_id TEXT, error_file_id TEXT, batch_id TEXT UNIQUE, remote_state TEXT, remote_usage TEXT,
 phase TEXT, lock_token TEXT, lock_until INTEGER, error_code TEXT, submitted_at TEXT, cancelled_at TEXT,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX openai_runs_owner ON openai_translation_runs(created_by,created_at);
--> statement-breakpoint
CREATE TABLE openai_translation_units (
 id TEXT PRIMARY KEY NOT NULL, run_id TEXT NOT NULL REFERENCES openai_translation_runs(id), reader_id TEXT NOT NULL REFERENCES paper_translation_jobs(id),
 ordinal INTEGER NOT NULL, page INTEGER NOT NULL, block_id TEXT NOT NULL, source_hash TEXT NOT NULL, cache_hash TEXT NOT NULL, payload TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'PENDING', upper_micro INTEGER NOT NULL, cost_micro INTEGER, usage TEXT, response_id TEXT, raw_result TEXT,
 zh TEXT, error_code TEXT, quality TEXT, reused_from TEXT, attempted INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
 UNIQUE(reader_id,ordinal)
);
--> statement-breakpoint
CREATE INDEX openai_units_run ON openai_translation_units(run_id,id);
--> statement-breakpoint
CREATE INDEX openai_units_cache ON openai_translation_units(cache_hash,state);
