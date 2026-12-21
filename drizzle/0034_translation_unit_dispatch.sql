CREATE INDEX openai_units_dispatch ON openai_translation_units(run_id,state,reader_id,ordinal);
--> statement-breakpoint
CREATE INDEX openai_units_reader_order ON openai_translation_units(run_id,reader_id,ordinal);
