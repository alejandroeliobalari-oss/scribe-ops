CREATE TABLE `late_notices` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`minutes` integer NOT NULL,
	`clinic_told_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `late_notices_shift_uq` ON `late_notices` (`shift_id`);--> statement-breakpoint
CREATE INDEX `late_notices_org_created_idx` ON `late_notices` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `pickup_waitlist` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`offered_at` text,
	`offer_until` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pickup_waitlist_uq` ON `pickup_waitlist` (`shift_id`,`scribe_id`);--> statement-breakpoint
CREATE INDEX `pickup_waitlist_due_idx` ON `pickup_waitlist` (`status`,`offer_until`);--> statement-breakpoint
CREATE TABLE `scribe_follows` (
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`kind` text NOT NULL,
	`target_id` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`scribe_id`, `kind`, `target_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scribe_follows_target_idx` ON `scribe_follows` (`org_id`,`kind`,`target_id`);--> statement-breakpoint
CREATE TABLE `site_emergencies` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`site_id` text NOT NULL,
	`date` text NOT NULL,
	`message` text NOT NULL,
	`closure_id` text,
	`cancelled` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_by_name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`closure_id`) REFERENCES `closures`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `site_emergencies_org_date_idx` ON `site_emergencies` (`org_id`,`date`);--> statement-breakpoint
CREATE TABLE `site_emergency_recipients` (
	`emergency_id` text NOT NULL,
	`kind` text NOT NULL,
	`person_id` text NOT NULL,
	`name` text NOT NULL,
	`token_hash` text,
	`unreachable` integer DEFAULT false NOT NULL,
	`read_at` text,
	PRIMARY KEY(`emergency_id`, `kind`, `person_id`),
	FOREIGN KEY (`emergency_id`) REFERENCES `site_emergencies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `site_emergency_token_uq` ON `site_emergency_recipients` (`token_hash`);--> statement-breakpoint
CREATE TABLE `sms_offers` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`user_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`phone` text NOT NULL,
	`sent_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`answered_at` text,
	`outcome` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sms_offers_phone_idx` ON `sms_offers` (`phone`,`sent_at`);--> statement-breakpoint
CREATE TABLE `zip_locations` (
	`zip` text PRIMARY KEY NOT NULL,
	`latitude` real,
	`longitude` real,
	`found` integer NOT NULL,
	`fetched_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `coverage_settings` ADD `waitlist_hold_minutes` integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE `scribes` ADD `is_float` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `scribes` ADD `home_zip` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `open_shift_alerts` text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE `shift_requests` ADD `part_starts_at` text;--> statement-breakpoint
ALTER TABLE `shift_requests` ADD `part_ends_at` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `open_reason` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `open_reason_source` text;