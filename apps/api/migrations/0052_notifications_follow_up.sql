CREATE TABLE `page_seen` (
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`page` text NOT NULL,
	`seen_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `page`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `page_views` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`area` text NOT NULL,
	`page` text NOT NULL,
	`day` text NOT NULL,
	PRIMARY KEY(`user_id`, `area`, `page`, `day`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_views_org_day_idx` ON `page_views` (`org_id`,`day`);--> statement-breakpoint
CREATE TABLE `snoozes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`item_type` text NOT NULL,
	`item_id` text NOT NULL,
	`until` text NOT NULL,
	`title` text NOT NULL,
	`link` text NOT NULL,
	`ended_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `snoozes_user_item_uq` ON `snoozes` (`user_id`,`item_type`,`item_id`);--> statement-breakpoint
CREATE INDEX `snoozes_until_idx` ON `snoozes` (`ended_at`,`until`);--> statement-breakpoint
ALTER TABLE `notification_prefs` ADD `channel_off` text;--> statement-breakpoint
ALTER TABLE `notification_prefs` ADD `quiet_start` text;--> statement-breakpoint
ALTER TABLE `notification_prefs` ADD `quiet_end` text;--> statement-breakpoint
ALTER TABLE `notification_prefs` ADD `digest` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `notification_queue` ADD `not_before` text;