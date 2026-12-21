CREATE TABLE `paper_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`attachment_id` text NOT NULL,
	`role` text NOT NULL,
	`version_label` text NOT NULL,
	`source_url` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`paper_id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`attachment_id`) REFERENCES `attachments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `paper_assets_paper_idx` ON `paper_assets` (`paper_id`);--> statement-breakpoint
CREATE TABLE `paper_readings` (
	`id` text PRIMARY KEY NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`sections` text DEFAULT '{}' NOT NULL,
	`brief` text DEFAULT '{}' NOT NULL,
	`evidence` text DEFAULT '[]' NOT NULL,
	`source_pdf_id` text,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_pdf_id`) REFERENCES `attachments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `paper_task_links` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`topic_id` text NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`note` text NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`paper_id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `paper_tasks_topic_idx` ON `paper_task_links` (`topic_id`);--> statement-breakpoint
CREATE TABLE `papers` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`metadata` text NOT NULL,
	`doi_key` text,
	`arxiv_key` text,
	`reading_state` text DEFAULT 'TO_READ' NOT NULL,
	`reader` text DEFAULT '' NOT NULL,
	`primary_pdf_id` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`request_hash` text NOT NULL,
	`fetch_status` text DEFAULT 'NOT_FETCHED' NOT NULL,
	`fetch_error` text,
	`fetch_updated_at` text,
	FOREIGN KEY (`thread_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `papers_thread_id_unique` ON `papers` (`thread_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `papers_doi_key_unique` ON `papers` (`doi_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `papers_arxiv_key_unique` ON `papers` (`arxiv_key`);--> statement-breakpoint
CREATE INDEX `papers_updated_idx` ON `papers` (`updated_at`);