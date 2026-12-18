CREATE TABLE `mentions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`by_user_id` text,
	`by_name` text NOT NULL,
	`where` text NOT NULL,
	`entity_id` text NOT NULL,
	`source_id` text NOT NULL,
	`excerpt` text NOT NULL,
	`link` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mentions_source_user_uq` ON `mentions` (`source_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `mentions_user_idx` ON `mentions` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `mentions_entity_idx` ON `mentions` (`org_id`,`where`,`entity_id`);--> statement-breakpoint
CREATE TABLE `stale_nudges` (
	`org_id` text NOT NULL,
	`item_key` text NOT NULL,
	`stage` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`org_id`, `item_key`, `stage`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `unusual_alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`kind` text NOT NULL,
	`scope` text NOT NULL,
	`subject_id` text NOT NULL,
	`subject_name` text NOT NULL,
	`recent_events` integer NOT NULL,
	`recent_shifts` integer NOT NULL,
	`baseline_events` integer NOT NULL,
	`baseline_shifts` integer NOT NULL,
	`week` text NOT NULL,
	`dismissed_at` text,
	`dismissed_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dismissed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unusual_alerts_uq` ON `unusual_alerts` (`org_id`,`kind`,`scope`,`subject_id`,`week`);--> statement-breakpoint
CREATE INDEX `unusual_alerts_org_idx` ON `unusual_alerts` (`org_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `users` ADD `start_page` text;