CREATE TABLE `time_card_corrections` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`shift_id` text,
	`provider_id` text,
	`provider_name` text,
	`site_name` text,
	`site_timezone` text NOT NULL,
	`work_date` text NOT NULL,
	`scheduled_start` text NOT NULL,
	`scheduled_end` text NOT NULL,
	`clock_in` text NOT NULL,
	`clock_out` text NOT NULL,
	`break_minutes` integer DEFAULT 0 NOT NULL,
	`reason` text NOT NULL,
	`note` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`late` integer DEFAULT false NOT NULL,
	`decided_by` text,
	`decided_by_name` text,
	`decision_note` text,
	`decided_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `time_card_scribe_idx` ON `time_card_corrections` (`scribe_id`,`work_date`);--> statement-breakpoint
CREATE INDEX `time_card_org_status_idx` ON `time_card_corrections` (`org_id`,`status`,`work_date`);--> statement-breakpoint
CREATE TABLE `time_card_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`reminder_days_before` text DEFAULT '2,0' NOT NULL,
	`reminder_hour` integer DEFAULT 8 NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
