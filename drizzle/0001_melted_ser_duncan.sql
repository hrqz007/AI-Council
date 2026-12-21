ALTER TABLE `access_tokens` ADD `permissions` text DEFAULT '["read","create","reply","status"]' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `agent_reply_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `last_reply_id` text;