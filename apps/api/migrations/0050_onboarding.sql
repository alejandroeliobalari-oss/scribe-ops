CREATE TABLE `first_week_checklists` (
	`scribe_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`ticks` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `first_week_org_idx` ON `first_week_checklists` (`org_id`);--> statement-breakpoint
CREATE TABLE `onboarding_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`kind` text NOT NULL,
	`subject_id` text NOT NULL,
	`subject_name` text NOT NULL,
	`input` text NOT NULL,
	`steps` text NOT NULL,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `onboarding_runs_org_idx` ON `onboarding_runs` (`org_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `scribes` ADD `emergency_contact_name` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `emergency_contact_phone` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `details_confirmed_at` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `portal_invited_at` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `portal_invite_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `scribes` ADD `app_installed_at` text;--> statement-breakpoint
ALTER TABLE `users` ADD `scribe_record_id` text;