CREATE TABLE `failure_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`data` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`maintainer_id` text NOT NULL,
	`created_by` text NOT NULL,
	`auth_method` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	`request_hash` text NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`maintainer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `failure_cases_thread_id_unique` ON `failure_cases` (`thread_id`);--> statement-breakpoint
CREATE INDEX `failure_cases_updated_idx` ON `failure_cases` (`updated_at`);--> statement-breakpoint
CREATE TABLE `failure_links` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`kind` text NOT NULL,
	`target_id` text NOT NULL,
	`topic_id` text NOT NULL,
	`label` text NOT NULL,
	`target_revision` integer,
	`target_sha256` text,
	`active` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `failure_cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `failure_links_target_idx` ON `failure_links` (`kind`,`target_id`,`active`);--> statement-breakpoint
CREATE INDEX `failure_links_case_idx` ON `failure_links` (`case_id`,`active`);