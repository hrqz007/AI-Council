ALTER TABLE `paper_translation_jobs` ADD `layout_sha256` text;--> statement-breakpoint
ALTER TABLE `paper_translation_jobs` ADD `layout_json` text DEFAULT '{}' NOT NULL;