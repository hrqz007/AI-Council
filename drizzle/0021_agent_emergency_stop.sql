CREATE TABLE `agent_control` (
	`id` text PRIMARY KEY NOT NULL,
	`stopped` integer DEFAULT 0 NOT NULL,
	`epoch` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `control_epoch` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `run_kind` text DEFAULT 'task' NOT NULL;--> statement-breakpoint
INSERT OR IGNORE INTO agent_control(id,stopped,epoch,updated_at) VALUES ('deepseek',0,0,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
--> statement-breakpoint
-- Retired monetary controls remain historical metadata; user tasks no longer enforce them.
UPDATE agent_runs SET state='PAUSED',phase='参与额度限制已移除，可手动继续',error=NULL
WHERE state IN ('BUDGET_PAUSED','LIMIT_REACHED');
