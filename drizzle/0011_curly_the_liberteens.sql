CREATE TABLE `paper_annotations` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`file_id` text NOT NULL,
	`file_sha256` text NOT NULL,
	`page` integer NOT NULL,
	`owner_id` text NOT NULL,
	`data` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`paper_id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`file_id`) REFERENCES `attachments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `paper_annotations_page_idx` ON `paper_annotations` (`paper_id`,`file_id`,`page`);--> statement-breakpoint
CREATE TABLE `paper_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`data` text NOT NULL,
	`source_pdf_id` text,
	`source_sha256` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`attribution` text NOT NULL,
	`created_by` text NOT NULL,
	`auth_method` text NOT NULL,
	`identity_scope` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`paper_id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_pdf_id`) REFERENCES `attachments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `paper_documents_paper_idx` ON `paper_documents` (`paper_id`,`kind`,`updated_at`);--> statement-breakpoint
CREATE TABLE `paper_metadata_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`source_url` text NOT NULL,
	`provider` text NOT NULL,
	`metadata` text NOT NULL,
	`fetched_by` text NOT NULL,
	`fetched_at` text NOT NULL,
	FOREIGN KEY (`paper_id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `paper_relations` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`target_paper_id` text NOT NULL,
	`kind` text NOT NULL,
	`note` text NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`paper_id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_paper_id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `paper_relations_source_idx` ON `paper_relations` (`paper_id`);--> statement-breakpoint
CREATE INDEX `paper_relations_target_idx` ON `paper_relations` (`target_paper_id`);