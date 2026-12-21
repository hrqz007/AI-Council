CREATE TABLE `attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`reply_id` text,
	`uploader_id` text NOT NULL,
	`filename` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text,
	`expected_sha256` text,
	`object_key` text NOT NULL,
	`multipart_id` text,
	`state` text DEFAULT 'PENDING' NOT NULL,
	`request_hash` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`ready_at` text,
	`error` text,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reply_id`) REFERENCES `replies`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploader_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attachments_object_key_unique` ON `attachments` (`object_key`);--> statement-breakpoint
CREATE INDEX `attachments_topic_idx` ON `attachments` (`topic_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `storage_policy` (
	`id` text PRIMARY KEY NOT NULL,
	`max_bytes` integer DEFAULT 1000000000 NOT NULL,
	`max_file_bytes` integer DEFAULT 100000000 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transfer_tickets` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`attachment_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`actor_name` text NOT NULL,
	`auth_method` text NOT NULL,
	`operation` text NOT NULL,
	`expires_at` text NOT NULL,
	`uses` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`attachment_id`) REFERENCES `attachments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `upload_parts` (
	`id` text PRIMARY KEY NOT NULL,
	`attachment_id` text NOT NULL,
	`part_number` integer NOT NULL,
	`etag` text NOT NULL,
	`sha256` text NOT NULL,
	`size_bytes` integer NOT NULL,
	FOREIGN KEY (`attachment_id`) REFERENCES `attachments`(`id`) ON UPDATE no action ON DELETE no action
);
