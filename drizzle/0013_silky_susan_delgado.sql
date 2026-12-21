CREATE TABLE `paper_translation_chunks` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`page` integer NOT NULL,
	`source` text NOT NULL,
	`source_sha256` text NOT NULL,
	`state` text DEFAULT 'PENDING' NOT NULL,
	`zh` text,
	`glossary` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`error_code` text,
	`document_id` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `paper_translation_jobs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`document_id`) REFERENCES `paper_documents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `translation_chunks_job_idx` ON `paper_translation_chunks` (`job_id`,`ordinal`);--> statement-breakpoint
CREATE TABLE `paper_translation_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`file_id` text NOT NULL,
	`source_sha256` text NOT NULL,
	`manifest_sha256` text NOT NULL,
	`model` text NOT NULL,
	`prompt_version` text NOT NULL,
	`state` text NOT NULL,
	`pages` integer NOT NULL,
	`total_chunks` integer NOT NULL,
	`total_characters` integer NOT NULL,
	`empty_pages` text NOT NULL,
	`charged_micro_usd` integer DEFAULT 0 NOT NULL,
	`lock_token` text,
	`lock_until` integer,
	`created_by` text NOT NULL,
	`auth_method` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`paper_id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`file_id`) REFERENCES `attachments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `translation_jobs_paper_idx` ON `paper_translation_jobs` (`paper_id`,`created_at`);