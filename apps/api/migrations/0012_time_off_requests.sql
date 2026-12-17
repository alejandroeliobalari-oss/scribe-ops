CREATE TABLE `time_off_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`notice` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`decided_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `time_off_scribe_idx` ON `time_off_requests` (`scribe_id`,`start_date`);--> statement-breakpoint
CREATE INDEX `time_off_org_status_idx` ON `time_off_requests` (`org_id`,`status`);--> statement-breakpoint
ALTER TABLE `providers` ADD `language` text;--> statement-breakpoint
ALTER TABLE `providers` ADD `gender_preference` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `language` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `gender_preference` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `personal_incentive_cents` integer;--> statement-breakpoint
ALTER TABLE `shifts` ADD `post_note` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `time_off_request_id` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `coverage_owner_user_id` text REFERENCES users(id);