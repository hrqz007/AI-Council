ALTER TABLE agent_runs ADD COLUMN workflow_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE agent_runs ADD COLUMN analysis_mode TEXT;
ALTER TABLE agent_runs ADD COLUMN material_manifest TEXT NOT NULL DEFAULT '[]';
ALTER TABLE agent_runs ADD COLUMN input_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN partial_text TEXT NOT NULL DEFAULT '';
-- Retire the old executable workflow; retain history and financial records.
UPDATE agent_runs SET state='RETIRED',phase='旧版自主讨论已下线',error='请使用选定材料的论文助手；此旧任务不再调用模型。',lock_token=NULL,lock_until=NULL WHERE workflow_version=1 AND state!='COMPLETED';
UPDATE agent_follow_settings SET enabled=0;
UPDATE agent_control SET epoch=epoch+1;
UPDATE agent_gate SET token=NULL,expires_at=0 WHERE id='deepseek';
