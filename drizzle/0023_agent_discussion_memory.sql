ALTER TABLE agent_runs ADD COLUMN parent_run_id TEXT;
ALTER TABLE agent_runs ADD COLUMN pending_changes TEXT NOT NULL DEFAULT '[]';
ALTER TABLE agent_runs ADD COLUMN followup_mode TEXT NOT NULL DEFAULT 'manual';
CREATE UNIQUE INDEX agent_followup_parent ON agent_runs(parent_run_id) WHERE parent_run_id IS NOT NULL;
CREATE TABLE agent_seen (
 run_id TEXT NOT NULL REFERENCES agent_runs(id),
 kind TEXT NOT NULL,
 object_id TEXT NOT NULL,
 version TEXT NOT NULL,
 PRIMARY KEY(run_id,kind,object_id)
);
CREATE TABLE agent_follow_settings (
 owner_id TEXT NOT NULL,
 topic_id TEXT NOT NULL REFERENCES topics(id),
 enabled INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(owner_id,topic_id)
);
CREATE TABLE agent_reads (
 run_id TEXT NOT NULL REFERENCES agent_runs(id),
 request_key TEXT NOT NULL,
 response_hash TEXT NOT NULL,
 locator TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(run_id,request_key)
);
