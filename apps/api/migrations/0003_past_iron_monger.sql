CREATE TABLE `email_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`kind` text NOT NULL,
	`to_email` text NOT NULL,
	`to_name` text,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`template_id` text,
	`subject_id` text,
	`dedupe_key` text,
	`gmail_message_id` text,
	`sent_by` text,
	`sent_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sent_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `email_outbox_org_created_idx` ON `email_outbox` (`org_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `email_outbox_dedupe_uq` ON `email_outbox` (`org_id`,`dedupe_key`);--> statement-breakpoint
CREATE TABLE `email_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`provider_notices_on` integer DEFAULT true NOT NULL,
	`shift_reminders_on` integer DEFAULT true NOT NULL,
	`reminder_hour` integer DEFAULT 17 NOT NULL,
	`booking_weekdays` text DEFAULT '[1,2,3,4,5]' NOT NULL,
	`booking_start_time` text DEFAULT '09:00' NOT NULL,
	`booking_end_time` text DEFAULT '17:00' NOT NULL,
	`booking_timezone` text DEFAULT 'America/New_York' NOT NULL,
	`meeting_minutes` integer DEFAULT 30 NOT NULL,
	`booking_horizon_days` integer DEFAULT 14 NOT NULL,
	`booking_min_notice_hours` integer DEFAULT 12 NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `google_connections` (
	`org_id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`refresh_token_enc` text NOT NULL,
	`access_token` text,
	`access_token_expires_at` integer,
	`scopes` text NOT NULL,
	`connected_by` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`connected_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `intro_meetings` ADD `ends_at` text;--> statement-breakpoint
ALTER TABLE `intro_meetings` ADD `meet_link` text;