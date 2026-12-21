CREATE TABLE `approval_sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `automation_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`max_steps` integer NOT NULL,
	`used_steps` integer DEFAULT 0 NOT NULL,
	`last_step_at` integer DEFAULT 0 NOT NULL,
	`expires_at` text NOT NULL,
	`stop_conditions` text NOT NULL,
	`created_at` text NOT NULL,
	`stopped_at` text,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `access_tokens` ADD `invocation_mode` text DEFAULT 'unverified' NOT NULL;--> statement-breakpoint
ALTER TABLE `approvals` ADD `level` text DEFAULT 'B' NOT NULL;--> statement-breakpoint
ALTER TABLE `approvals` ADD `stop_conditions` text DEFAULT '以原审批范围中记录的停止条件为准' NOT NULL;--> statement-breakpoint
ALTER TABLE `replies` ADD `reply_to_id` text;--> statement-breakpoint
ALTER TABLE `replies` ADD `content_hash` text;--> statement-breakpoint
ALTER TABLE `replies` ADD `invocation_mode` text DEFAULT 'unverified' NOT NULL;--> statement-breakpoint
ALTER TABLE `replies` ADD `run_id` text;