CREATE TABLE `access_review_items` (
	`review_id` text NOT NULL,
	`user_id` text NOT NULL,
	`decision` text NOT NULL,
	`role` text NOT NULL,
	`divisions` text DEFAULT '[]' NOT NULL,
	`decided_by_name` text,
	`decided_at` text NOT NULL,
	PRIMARY KEY(`review_id`, `user_id`),
	FOREIGN KEY (`review_id`) REFERENCES `access_reviews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `access_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`quarter` text NOT NULL,
	`started_at` text NOT NULL,
	`completed_at` text,
	`completed_by_name` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `access_reviews_quarter_uq` ON `access_reviews` (`org_id`,`quarter`);--> statement-breakpoint
CREATE TABLE `job_runs` (
	`job` text PRIMARY KEY NOT NULL,
	`cron` text NOT NULL,
	`last_started_at` text,
	`last_finished_at` text,
	`last_ok` integer DEFAULT true NOT NULL,
	`last_error` text,
	`last_duration_ms` integer,
	`runs` integer DEFAULT 0 NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `manager_handovers` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`from_user_id` text,
	`from_name` text NOT NULL,
	`to_user_id` text,
	`to_name` text NOT NULL,
	`by_name` text,
	`moved` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`to_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `manager_handovers_org_idx` ON `manager_handovers` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `settings_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`area` text NOT NULL,
	`row_key` text NOT NULL,
	`before` text,
	`after` text,
	`changed_by` text,
	`changed_by_name` text,
	`revert_of` text,
	`reverted_at` text,
	`reverted_by_name` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`changed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `settings_changes_org_idx` ON `settings_changes` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `settings_changes_row_idx` ON `settings_changes` (`org_id`,`area`,`row_key`);--> statement-breakpoint
CREATE TABLE `usage_daily` (
	`day` text NOT NULL,
	`metric` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`value` integer DEFAULT 0 NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`day`, `metric`, `org_id`)
);
