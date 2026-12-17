CREATE TABLE `pay_holidays` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`date` text NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pay_holidays_org_date_uq` ON `pay_holidays` (`org_id`,`date`);--> statement-breakpoint
CREATE TABLE `pay_period_signoffs` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`period_end` text NOT NULL,
	`signed_by_name` text NOT NULL,
	`signed_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `period_end`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `attendance_records` ADD `early_minutes` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `attendance_settings` ADD `early_clock_in` text DEFAULT 'block' NOT NULL;--> statement-breakpoint
ALTER TABLE `attendance_settings` ADD `clock_out_nudge_minutes` integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE `attendance_settings` ADD `points_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `attendance_settings` ADD `points_late` real DEFAULT 0.5 NOT NULL;--> statement-breakpoint
ALTER TABLE `attendance_settings` ADD `points_no_show` real DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE `attendance_settings` ADD `points_call_out` real DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `attendance_settings` ADD `points_roll_off_months` integer DEFAULT 12 NOT NULL;--> statement-breakpoint
ALTER TABLE `attendance_settings` ADD `points_alert_at` real DEFAULT 6 NOT NULL;--> statement-breakpoint
ALTER TABLE `call_outs` ADD `start_time` text;--> statement-breakpoint
ALTER TABLE `call_outs` ADD `end_time` text;--> statement-breakpoint
ALTER TABLE `call_outs` ADD `reason_category` text;--> statement-breakpoint
ALTER TABLE `time_off_requests` ADD `start_time` text;--> statement-breakpoint
ALTER TABLE `time_off_requests` ADD `end_time` text;--> statement-breakpoint
ALTER TABLE `time_off_requests` ADD `reason_category` text;--> statement-breakpoint
ALTER TABLE `time_off_requests` ADD `decided_by` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `time_off_rules` ADD `advance_reminder_days` integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE `time_off_rules` ADD `leave_steps` text;