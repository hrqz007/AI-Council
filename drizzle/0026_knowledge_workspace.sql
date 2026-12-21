CREATE TABLE `attachment_text_index` (
	`attachment_id` text PRIMARY KEY NOT NULL,
	`sha256` text NOT NULL,
	`state` text NOT NULL,
	`next_page` integer DEFAULT 1 NOT NULL,
	`total_pages` integer DEFAULT 0 NOT NULL,
	`truncated` integer DEFAULT 0 NOT NULL,
	`error` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`attachment_id`) REFERENCES `attachments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `attachment_text_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`attachment_id` text NOT NULL,
	`sha256` text NOT NULL,
	`page` integer NOT NULL,
	`body` text NOT NULL,
	FOREIGN KEY (`attachment_id`) REFERENCES `attachments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attachment_text_pages_file_page_idx` ON `attachment_text_pages` (`attachment_id`,`page`);--> statement-breakpoint
CREATE TABLE `course_lessons` (
	`id` text PRIMARY KEY NOT NULL,
	`course_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`position` integer NOT NULL,
	`material_state` text DEFAULT 'PLANNED' NOT NULL,
	`reply_id` text,
	`attachment_ids` text DEFAULT '[]' NOT NULL,
	`paper_ids` text DEFAULT '[]' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`deleted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reply_id`) REFERENCES `replies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `course_lessons_order_idx` ON `course_lessons` (`course_id`,`position`);--> statement-breakpoint
CREATE TABLE `course_progress` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`lesson_id` text NOT NULL,
	`state` text DEFAULT 'NOT_STARTED' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lesson_id`) REFERENCES `course_lessons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `course_progress_owner_lesson_idx` ON `course_progress` (`owner_id`,`lesson_id`);--> statement-breakpoint
CREATE TABLE `courses` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`kind` text DEFAULT 'learning' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`deleted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `courses_topic_id_unique` ON `courses` (`topic_id`);--> statement-breakpoint
CREATE TABLE `reply_favorites` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`reply_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reply_id`) REFERENCES `replies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reply_favorites_owner_reply_idx` ON `reply_favorites` (`owner_id`,`reply_id`);
--> statement-breakpoint
CREATE TRIGGER discussion_courses_insert AFTER INSERT ON courses BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT t.id,'topic',t.id,'updated',t.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM topics t WHERE t.id=NEW.topic_id;
END;

--> statement-breakpoint
CREATE TRIGGER discussion_courses_update AFTER UPDATE ON courses BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT t.id,'topic',t.id,'updated',t.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM topics t WHERE t.id=NEW.topic_id;
END;

--> statement-breakpoint
CREATE TRIGGER discussion_courses_delete AFTER DELETE ON courses BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT t.id,'topic',t.id,'updated',t.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM topics t WHERE t.id=OLD.topic_id;
END;

--> statement-breakpoint
CREATE TRIGGER discussion_course_lessons_insert AFTER INSERT ON course_lessons BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT t.id,'topic',t.id,'updated',t.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM topics t WHERE t.id=(SELECT topic_id FROM courses WHERE id=NEW.course_id);
END;

--> statement-breakpoint
CREATE TRIGGER discussion_course_lessons_update AFTER UPDATE ON course_lessons BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT t.id,'topic',t.id,'updated',t.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM topics t WHERE t.id=(SELECT topic_id FROM courses WHERE id=NEW.course_id);
END;

--> statement-breakpoint
CREATE TRIGGER discussion_course_lessons_delete AFTER DELETE ON course_lessons BEGIN
 INSERT INTO discussion_events(topic_id,object_type,object_id,operation,is_test,created_at) SELECT t.id,'topic',t.id,'updated',t.is_test,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM topics t WHERE t.id=(SELECT topic_id FROM courses WHERE id=OLD.course_id);
END;
