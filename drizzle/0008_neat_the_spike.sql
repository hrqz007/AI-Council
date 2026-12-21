CREATE TABLE `content_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`object_type` text NOT NULL,
	`object_id` text NOT NULL,
	`topic_id` text NOT NULL,
	`revision` integer NOT NULL,
	`before_content` text NOT NULL,
	`after_content` text NOT NULL,
	`actor_id` text NOT NULL,
	`actor_name` text NOT NULL,
	`auth_method` text NOT NULL,
	`reason` text NOT NULL,
	`request_hash` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `revisions_object_idx` ON `content_revisions` (`object_type`,`object_id`,`revision`);--> statement-breakpoint
ALTER TABLE `attachments` ADD `metadata_revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `attachments` ADD `display_name` text;--> statement-breakpoint
ALTER TABLE `attachments` ADD `description` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `attachments` ADD `display_order` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `attachments` ADD `is_important` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `attachments` ADD `replaces_id` text;--> statement-breakpoint
ALTER TABLE `attachments` ADD `edited_at` text;--> statement-breakpoint
ALTER TABLE `replies` ADD `content_revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `replies` ADD `edited_at` text;--> statement-breakpoint
ALTER TABLE `topics` ADD `content_revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `topics` ADD `tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `topics` ADD `task_description` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `topics` ADD `edited_at` text;