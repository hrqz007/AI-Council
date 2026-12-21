CREATE TABLE `agent_gate` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text,
	`expires_at` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `agent_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`goal` text NOT NULL,
	`paper_ids` text NOT NULL,
	`model` text NOT NULL,
	`config_revision` integer NOT NULL,
	`input_price` real NOT NULL,
	`output_price` real NOT NULL,
	`max_output_tokens` integer NOT NULL,
	`max_calls` integer NOT NULL,
	`calls` integer DEFAULT 0 NOT NULL,
	`budget_micro_usd` integer NOT NULL,
	`charged_micro_usd` integer DEFAULT 0 NOT NULL,
	`state` text NOT NULL,
	`phase` text NOT NULL,
	`messages` text NOT NULL,
	`events` text DEFAULT '[]' NOT NULL,
	`final_text` text,
	`reply_id` text,
	`error` text,
	`lock_token` text,
	`lock_until` integer,
	`request_hash` text NOT NULL,
	`protocol_version` text NOT NULL,
	`protocol_sha256` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `agent_runs_topic_idx` ON `agent_runs` (`topic_id`,`created_at`);--> statement-breakpoint
INSERT OR IGNORE INTO agent_gate(id,expires_at) VALUES ('deepseek',0);
