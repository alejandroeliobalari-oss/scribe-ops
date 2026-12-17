CREATE TABLE `day_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`date` text NOT NULL,
	`division_id` text DEFAULT '' NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`author_user_id` text,
	`author_name` text NOT NULL,
	`updated_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `day_notes_org_date_idx` ON `day_notes` (`org_id`,`date`);--> statement-breakpoint
CREATE TABLE `pattern_suggestion_dismissals` (
	`org_id` text NOT NULL,
	`key` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`org_id`, `key`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `schedule_snapshots` (
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`through` text NOT NULL,
	`shifts` text NOT NULL,
	`published_at` text NOT NULL,
	PRIMARY KEY(`org_id`, `scribe_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `providers` ADD `start_date` text;--> statement-breakpoint
ALTER TABLE `providers` ADD `end_date` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `remote` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `weekly_patterns` ADD `remote` integer DEFAULT false NOT NULL;