CREATE TABLE `learning_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`kind` text NOT NULL,
	`data` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`review_count` integer DEFAULT 0 NOT NULL,
	`interval_days` integer DEFAULT 0 NOT NULL,
	`due_at` text NOT NULL,
	`deleted` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `learning_owner_kind_idx` ON `learning_entries` (`owner_id`,`kind`,`updated_at`);--> statement-breakpoint
CREATE INDEX `learning_owner_due_idx` ON `learning_entries` (`owner_id`,`deleted`,`due_at`);--> statement-breakpoint
CREATE TABLE `reading_translations` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`paper_id` text DEFAULT '' NOT NULL,
	`source` text NOT NULL,
	`model` text NOT NULL,
	`state` text DEFAULT 'PENDING' NOT NULL,
	`zh` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`charged_micro_usd` integer DEFAULT 0 NOT NULL,
	`lock_token` text,
	`lock_until` integer,
	`error_code` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `reading_translation_paper_idx` ON `reading_translations` (`paper_id`);--> statement-breakpoint
CREATE INDEX `reading_translation_lock_idx` ON `reading_translations` (`lock_until`);