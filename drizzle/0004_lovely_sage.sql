CREATE TABLE `summary_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`base_revision` integer NOT NULL,
	`content` text NOT NULL,
	`author_id` text NOT NULL,
	`author_name` text NOT NULL,
	`state` text DEFAULT 'DRAFT' NOT NULL,
	`accepted_revision` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `summary_topic_idx` ON `summary_versions` (`topic_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `topic_summaries` (
	`topic_id` text PRIMARY KEY NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`content` text NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
