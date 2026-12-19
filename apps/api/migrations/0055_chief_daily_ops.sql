CREATE TABLE `call_list_outcomes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`outcome` text NOT NULL,
	`note` text,
	`by_user_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `call_list_shift_idx` ON `call_list_outcomes` (`shift_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `chief_backups` (
	`user_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`backup_user_id` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`backup_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chief_backups_backup_idx` ON `chief_backups` (`backup_user_id`);--> statement-breakpoint
CREATE TABLE `chief_ops_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`office_start` text DEFAULT '08:00' NOT NULL,
	`office_end` text DEFAULT '17:00' NOT NULL,
	`office_days` text DEFAULT '[1,2,3,4,5]' NOT NULL,
	`on_call_first_minutes` integer DEFAULT 15 NOT NULL,
	`risk_check_on` integer DEFAULT true NOT NULL,
	`risk_check_hour` integer DEFAULT 15 NOT NULL,
	`new_scribe_shifts` integer DEFAULT 5 NOT NULL,
	`confirmations_on` integer DEFAULT true NOT NULL,
	`confirm_days_ahead` integer DEFAULT 7 NOT NULL,
	`unconfirmed_warn_days` integer DEFAULT 2 NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `manager_days_off` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `manager_day_off_uq` ON `manager_days_off` (`user_id`,`date`);--> statement-breakpoint
CREATE INDEX `manager_days_off_org_date_idx` ON `manager_days_off` (`org_id`,`date`);--> statement-breakpoint
CREATE TABLE `on_call_shifts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`date` text NOT NULL,
	`division_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `on_call_one_per_division` ON `on_call_shifts` (`org_id`,`date`,`division_id`);--> statement-breakpoint
CREATE INDEX `on_call_user_idx` ON `on_call_shifts` (`user_id`,`date`);--> statement-breakpoint
CREATE TABLE `shift_confirmations` (
	`shift_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`via` text DEFAULT 'portal' NOT NULL,
	`confirmed_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `shift_confirmations_scribe_idx` ON `shift_confirmations` (`scribe_id`);