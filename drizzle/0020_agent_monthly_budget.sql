CREATE TABLE `agent_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`month` text NOT NULL,
	`created_at` text NOT NULL,
	`reserved_micro_usd` integer NOT NULL,
	`charged_micro_usd` integer NOT NULL,
	`state` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `agent_usage_month_idx` ON `agent_usage` (`month`);--> statement-breakpoint
CREATE INDEX `agent_usage_run_idx` ON `agent_usage` (`run_id`);--> statement-breakpoint
-- Preserve existing authorization for the current month only. Recurrence is opt-in.
UPDATE settings SET value=json_set(value,
 '$.max_month_usd',json_extract(value,'$.max_total_usd'),
 '$.budget_month',strftime('%Y-%m','now','+8 hours'),
 '$.renew_monthly',json('false'),
 '$.execution_revision',json_extract(value,'$.revision'))
WHERE key='deepseek_agent_v1' AND json_extract(value,'$.max_month_usd') IS NULL;
--> statement-breakpoint
-- v46 did not retain per-request timestamps. Preserve its totals using each run's start month.
INSERT OR IGNORE INTO agent_usage(id,run_id,month,created_at,reserved_micro_usd,charged_micro_usd,state)
SELECT 'legacy:'||id,id,strftime('%Y-%m',created_at,'+8 hours'),created_at,charged_micro_usd,charged_micro_usd,'LEGACY'
FROM agent_runs WHERE charged_micro_usd>0;
--> statement-breakpoint
UPDATE agent_runs SET state='BUDGET_PAUSED',phase='预算规则已更新，可继续检查额度'
WHERE state='LIMIT_REACHED' AND phase='剩余额度不足以预留下一次请求';
