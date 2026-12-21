CREATE TABLE `protocol_acks` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`version` text NOT NULL,
	`sha256` text NOT NULL,
	`read_at` text NOT NULL,
	`acknowledged_at` text,
	`auth_method` text NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`version`) REFERENCES `protocol_versions`(`version`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `protocol_actor_idx` ON `protocol_acks` (`actor_id`,`version`);--> statement-breakpoint
CREATE TABLE `protocol_versions` (
	`version` text PRIMARY KEY NOT NULL,
	`source_topic_id` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`sha256` text NOT NULL,
	`state` text NOT NULL,
	`created_at` text NOT NULL,
	`confirmed_at` text,
	`confirmed_by` text,
	`change_note` text NOT NULL,
	FOREIGN KEY (`source_topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `recycle_items` (
	`id` text PRIMARY KEY NOT NULL,
	`object_type` text NOT NULL,
	`object_id` text NOT NULL,
	`topic_id` text NOT NULL,
	`label` text NOT NULL,
	`deleted_by` text NOT NULL,
	`auth_method` text NOT NULL,
	`deleted_at` text NOT NULL,
	`restored_by` text,
	`restored_at` text,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recycle_deleted_idx` ON `recycle_items` (`deleted_at`);--> statement-breakpoint
CREATE TABLE `team_protocol` (
	`id` text PRIMARY KEY NOT NULL,
	`active_version` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`active_version`) REFERENCES `protocol_versions`(`version`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `attachments` ADD `deleted_at` text;--> statement-breakpoint
ALTER TABLE `replies` ADD `deleted_at` text;--> statement-breakpoint
ALTER TABLE `topics` ADD `deleted_at` text;