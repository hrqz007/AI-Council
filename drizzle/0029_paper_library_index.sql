CREATE TABLE `paper_cards` (
	`id` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`source_sha256` text,
	`metadata_revision` integer NOT NULL,
	`revision` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `paper_overviews` (
	`id` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`revision` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `paper_route_members` (
	`id` text PRIMARY KEY NOT NULL,
	`paper_id` text NOT NULL,
	`route_id` text NOT NULL,
	FOREIGN KEY (`paper_id`) REFERENCES `papers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`route_id`) REFERENCES `paper_routes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `paper_route_members_route_idx` ON `paper_route_members` (`route_id`,`paper_id`);--> statement-breakpoint
CREATE TABLE `paper_routes` (
	`id` text PRIMARY KEY NOT NULL,
	`collection` text NOT NULL,
	`data` text NOT NULL,
	`revision` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `paper_routes_collection_idx` ON `paper_routes` (`collection`,`id`);--> statement-breakpoint
