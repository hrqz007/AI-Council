CREATE TABLE `backup_guards` (
	`id` text PRIMARY KEY NOT NULL,
	`ok` integer NOT NULL,
	CONSTRAINT "backup_guard_ok" CHECK("backup_guards"."ok"=1)
);
--> statement-breakpoint
CREATE TABLE `backup_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`actor_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backup_keys_token_hash_unique` ON `backup_keys` (`token_hash`);--> statement-breakpoint
CREATE TABLE `backup_records` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`backup_id` text NOT NULL,
	`table_name` text NOT NULL,
	`row_key` text NOT NULL,
	`payload` text NOT NULL,
	FOREIGN KEY (`backup_id`) REFERENCES `backup_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `backup_records_page_idx` ON `backup_records` (`backup_id`,`id`);--> statement-breakpoint
CREATE TABLE `backup_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`key_id` text NOT NULL,
	`request_id` text NOT NULL,
	`state` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`source_sha256` text NOT NULL,
	`snapshot_bytes` integer DEFAULT 0 NOT NULL,
	`row_count` integer DEFAULT 0 NOT NULL,
	`client_report` text,
	`completed_at` text,
	FOREIGN KEY (`key_id`) REFERENCES `backup_keys`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `backup_runs_key_idx` ON `backup_runs` (`key_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `backup_runs_request_idx` ON `backup_runs` (`key_id`,`request_id`);