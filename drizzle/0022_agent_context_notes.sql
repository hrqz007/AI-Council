ALTER TABLE agent_runs ADD COLUMN context_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN context_pending TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN context_compactions INTEGER NOT NULL DEFAULT 0;
