CREATE TABLE `attendance_records` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`shift_id` text,
	`scribe_id` text NOT NULL,
	`time_code_id` text,
	`provider_id` text,
	`work_date` text,
	`approval` text,
	`approved_by` text,
	`clock_in_at` text,
	`clock_out_at` text,
	`in_distance_m` integer,
	`out_distance_m` integer,
	`far_from_site` integer DEFAULT false NOT NULL,
	`status` text,
	`late_minutes` integer DEFAULT 0 NOT NULL,
	`source` text DEFAULT 'clock' NOT NULL,
	`note` text,
	`marked_by` text,
	`marked_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`time_code_id`) REFERENCES `time_codes`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`marked_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_shift_uq` ON `attendance_records` (`shift_id`);--> statement-breakpoint
CREATE INDEX `attendance_org_scribe_idx` ON `attendance_records` (`org_id`,`scribe_id`,`work_date`);--> statement-breakpoint
CREATE TABLE `attendance_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`clock_in_mode` text DEFAULT 'note_location' NOT NULL,
	`radius_meters` integer DEFAULT 300 NOT NULL,
	`early_minutes` integer DEFAULT 30 NOT NULL,
	`late_grace_minutes` integer DEFAULT 5 NOT NULL,
	`missing_after_minutes` integer DEFAULT 30 NOT NULL,
	`reconcile_minutes` integer DEFAULT 30 NOT NULL,
	`probation_days` integer DEFAULT 90 NOT NULL,
	`stalled_days` integer DEFAULT 14 NOT NULL,
	`free_clock_approval` integer DEFAULT false NOT NULL,
	`requirements_seeded` integer DEFAULT false NOT NULL,
	`time_codes_seeded` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `offboarding_items` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`key` text NOT NULL,
	`done_at` text,
	`done_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`done_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `offboarding_item_uq` ON `offboarding_items` (`scribe_id`,`key`);--> statement-breakpoint
CREATE TABLE `overtime_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`requested_by` text,
	`decided_by` text,
	`decided_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `overtime_shift_scribe_uq` ON `overtime_approvals` (`shift_id`,`scribe_id`);--> statement-breakpoint
CREATE INDEX `overtime_org_status_idx` ON `overtime_approvals` (`org_id`,`status`);--> statement-breakpoint
CREATE TABLE `provider_pulses` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`period` text NOT NULL,
	`token_hash` text NOT NULL,
	`rating` integer,
	`comment` text,
	`sent_at` text,
	`answered_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_pulse_period_uq` ON `provider_pulses` (`provider_id`,`period`);--> statement-breakpoint
CREATE UNIQUE INDEX `provider_pulse_token_uq` ON `provider_pulses` (`token_hash`);--> statement-breakpoint
CREATE TABLE `requirement_types` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`renewal_months` integer,
	`remind_days_before` integer DEFAULT 30 NOT NULL,
	`required_for_start` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `scribe_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`author_user_id` text,
	`author_name` text NOT NULL,
	`body` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `scribe_notes_scribe_idx` ON `scribe_notes` (`scribe_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `scribe_requirements` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`type_id` text NOT NULL,
	`completed_on` text,
	`expires_on` text,
	`updated_by` text,
	`updated_at` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`type_id`) REFERENCES `requirement_types`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scribe_requirement_uq` ON `scribe_requirements` (`scribe_id`,`type_id`);--> statement-breakpoint
CREATE INDEX `scribe_requirements_expiry_idx` ON `scribe_requirements` (`org_id`,`expires_on`);--> statement-breakpoint
CREATE TABLE `time_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`workday_code` text,
	`kind` text NOT NULL,
	`for_training` integer DEFAULT false NOT NULL,
	`check_location` integer DEFAULT true NOT NULL,
	`provider_ids` text DEFAULT '[]' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `training_shifts` (
	`shift_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`trainee_scribe_id` text NOT NULL,
	`trainer_scribe_id` text NOT NULL,
	`trainer_shift_id` text,
	`kind` text DEFAULT 'shadow' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`trainee_scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`trainer_scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`trainer_shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `training_trainee_idx` ON `training_shifts` (`org_id`,`trainee_scribe_id`);--> statement-breakpoint
ALTER TABLE `providers` ADD `needed_skills` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `providers` ADD `onboarding` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `providers` ADD `share_token_hash` text;--> statement-breakpoint
ALTER TABLE `providers` ADD `share_token_created_at` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `employee_id` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `skills` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `scribes` ADD `onboarding_stage` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `onboarding_stage_at` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `probation_reason` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `probation_review_on` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `latitude` real;--> statement-breakpoint
ALTER TABLE `sites` ADD `longitude` real;