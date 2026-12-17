CREATE TABLE `blackout_dates` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`label` text NOT NULL,
	`division_id` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `blackout_org_idx` ON `blackout_dates` (`org_id`,`start_date`);--> statement-breakpoint
CREATE TABLE `kudos` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`shift_id` text,
	`from_user_id` text,
	`from_name` text NOT NULL,
	`message` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `kudos_scribe_idx` ON `kudos` (`scribe_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `recurring_unavailability` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`weekday` integer NOT NULL,
	`start_time` text,
	`end_time` text,
	`note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `recurring_unavailability_scribe_idx` ON `recurring_unavailability` (`scribe_id`);--> statement-breakpoint
CREATE TABLE `time_off_rules` (
	`org_id` text PRIMARY KEY NOT NULL,
	`advance_notice_months` integer DEFAULT 2 NOT NULL,
	`call_out_days` integer DEFAULT 1 NOT NULL,
	`pay_period_days` integer DEFAULT 14 NOT NULL,
	`pay_period_anchor` text DEFAULT '2026-01-04' NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `scribes` ADD `preferences` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `calendar_feed_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `scribes_calendar_feed_uq` ON `scribes` (`calendar_feed_token`);--> statement-breakpoint
ALTER TABLE `sites` ADD `entrance` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `parking` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `clinic_contact` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `ehr` text;