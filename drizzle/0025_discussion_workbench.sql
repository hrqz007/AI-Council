CREATE TABLE `discussion_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`reader_id` text NOT NULL,
	`from_seq` integer NOT NULL,
	`through_seq` integer NOT NULL,
	`expires_at` text NOT NULL,
	`acknowledged_at` text,
	FOREIGN KEY (`reader_id`) REFERENCES `discussion_readers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `discussion_deliveries_reader` ON `discussion_deliveries` (`reader_id`,`expires_at`);--> statement-breakpoint
CREATE TABLE `discussion_events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`topic_id` text NOT NULL,
	`object_type` text NOT NULL,
	`object_id` text NOT NULL,
	`operation` text NOT NULL,
	`is_test` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `discussion_events_topic_seq` ON `discussion_events` (`topic_id`,`seq`);--> statement-breakpoint
CREATE INDEX `discussion_events_object` ON `discussion_events` (`object_type`,`object_id`,`seq`);--> statement-breakpoint
CREATE TABLE `discussion_index_state` (
	`id` text PRIMARY KEY NOT NULL,
	`ready` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `discussion_readers` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`label` text NOT NULL,
	`topic_id` text,
	`include_tests` integer DEFAULT 0 NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `discussion_readers_actor` ON `discussion_readers` (`actor_id`);--> statement-breakpoint
CREATE TABLE `topic_read_marks` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`topic_id` text NOT NULL,
	`through_seq` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `topic_read_marks_actor_topic` ON `topic_read_marks` (`actor_id`,`topic_id`);--> statement-breakpoint
ALTER TABLE `summary_versions` ADD `covered_event_seq` integer;--> statement-breakpoint
ALTER TABLE `topic_summaries` ADD `covered_event_seq` integer;
--> statement-breakpoint
CREATE TRIGGER discussion_topics_insert AFTER INSERT ON topics
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.id,'topic',NEW.id,'create',NEW.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_topics_update AFTER UPDATE ON topics WHEN (OLD.title IS NOT NEW.title OR OLD.body IS NOT NEW.body OR OLD.category_id IS NOT NEW.category_id OR OLD.tags IS NOT NEW.tags OR OLD.task_description IS NOT NEW.task_description OR OLD.github_url IS NOT NEW.github_url OR OLD.is_test IS NOT NEW.is_test OR OLD.deleted_at IS NOT NEW.deleted_at)
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.id,'topic',NEW.id,CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' WHEN OLD.deleted_at IS NOT NULL THEN 'restore' ELSE 'update' END,NEW.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_topics_delete AFTER DELETE ON topics
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (OLD.id,'topic',OLD.id,'delete',OLD.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_replies_insert AFTER INSERT ON replies
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.topic_id,'reply',NEW.id,'create',COALESCE((SELECT is_test FROM topics WHERE id=NEW.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_replies_update AFTER UPDATE ON replies WHEN (OLD.body IS NOT NEW.body OR OLD.reply_to_id IS NOT NEW.reply_to_id OR OLD.deleted_at IS NOT NEW.deleted_at)
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.topic_id,'reply',NEW.id,CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' WHEN OLD.deleted_at IS NOT NULL THEN 'restore' ELSE 'update' END,COALESCE((SELECT is_test FROM topics WHERE id=NEW.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_replies_delete AFTER DELETE ON replies
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (OLD.topic_id,'reply',OLD.id,'delete',COALESCE((SELECT is_test FROM topics WHERE id=OLD.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_attachments_insert AFTER INSERT ON attachments WHEN NEW.state='READY'
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.topic_id,'attachment',NEW.id,'create',COALESCE((SELECT is_test FROM topics WHERE id=NEW.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_attachments_update AFTER UPDATE ON attachments WHEN (OLD.state IS NOT NEW.state OR OLD.display_name IS NOT NEW.display_name OR OLD.description IS NOT NEW.description OR OLD.display_order IS NOT NEW.display_order OR OLD.is_important IS NOT NEW.is_important OR OLD.reply_id IS NOT NEW.reply_id OR OLD.replaces_id IS NOT NEW.replaces_id OR OLD.deleted_at IS NOT NEW.deleted_at) AND (OLD.state='READY' OR NEW.state='READY')
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.topic_id,'attachment',NEW.id,CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' WHEN OLD.deleted_at IS NOT NULL THEN 'restore' ELSE 'update' END,COALESCE((SELECT is_test FROM topics WHERE id=NEW.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_attachments_delete AFTER DELETE ON attachments WHEN OLD.state='READY'
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (OLD.topic_id,'attachment',OLD.id,'delete',COALESCE((SELECT is_test FROM topics WHERE id=OLD.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_tasks_insert AFTER INSERT ON tasks
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.topic_id,'task',NEW.topic_id,'create',COALESCE((SELECT is_test FROM topics WHERE id=NEW.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_tasks_update AFTER UPDATE ON tasks WHEN (OLD.status IS NOT NEW.status OR OLD.assignee IS NOT NEW.assignee OR OLD.next_actor IS NOT NEW.next_actor)
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.topic_id,'task',NEW.topic_id,'update',COALESCE((SELECT is_test FROM topics WHERE id=NEW.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_tasks_delete AFTER DELETE ON tasks
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (OLD.topic_id,'task',OLD.topic_id,'delete',COALESCE((SELECT is_test FROM topics WHERE id=OLD.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_topic_summaries_insert AFTER INSERT ON topic_summaries
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.topic_id,'summary',NEW.topic_id,'create',COALESCE((SELECT is_test FROM topics WHERE id=NEW.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_topic_summaries_update AFTER UPDATE ON topic_summaries WHEN (OLD.revision IS NOT NEW.revision OR OLD.content IS NOT NEW.content OR OLD.covered_event_seq IS NOT NEW.covered_event_seq)
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (NEW.topic_id,'summary',NEW.topic_id,'update',COALESCE((SELECT is_test FROM topics WHERE id=NEW.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_topic_summaries_delete AFTER DELETE ON topic_summaries
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at)
 VALUES (OLD.topic_id,'summary',OLD.topic_id,'delete',COALESCE((SELECT is_test FROM topics WHERE id=OLD.topic_id),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER discussion_topic_scope_update AFTER UPDATE OF is_test ON topics WHEN OLD.is_test!=NEW.is_test
BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) VALUES(NEW.id,'topic',NEW.id,'scope_changed',OLD.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT NEW.id,'reply',id,'snapshot',NEW.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM replies WHERE topic_id=NEW.id AND deleted_at IS NULL;
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT NEW.id,'attachment',id,'snapshot',NEW.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM attachments WHERE topic_id=NEW.id AND state='READY' AND deleted_at IS NULL;
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT NEW.id,'task',topic_id,'snapshot',NEW.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM tasks WHERE topic_id=NEW.id;
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT NEW.id,'summary',topic_id,'snapshot',NEW.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM topic_summaries WHERE topic_id=NEW.id;
END;
