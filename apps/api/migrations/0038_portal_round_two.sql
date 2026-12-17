CREATE TABLE `exit_surveys` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`last_day_available` text NOT NULL,
	`declined` integer DEFAULT false NOT NULL,
	`reason` text,
	`recommend` integer,
	`change` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exit_surveys_scribe_lda_uq` ON `exit_surveys` (`scribe_id`,`last_day_available`);--> statement-breakpoint
CREATE INDEX `exit_surveys_org_idx` ON `exit_surveys` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `handoff_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`body` text NOT NULL,
	`hidden_at` text,
	`hidden_by` text,
	`hidden_by_name` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`hidden_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `handoff_notes_provider_scribe_uq` ON `handoff_notes` (`provider_id`,`scribe_id`);--> statement-breakpoint
CREATE INDEX `handoff_notes_org_idx` ON `handoff_notes` (`org_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `portal_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`category` text NOT NULL,
	`url` text,
	`body` text,
	`summary` text,
	`pinned` integer DEFAULT false NOT NULL,
	`updated_by` text,
	`updated_by_name` text,
	`archived_at` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `portal_documents_org_idx` ON `portal_documents` (`org_id`,`category`);--> statement-breakpoint
CREATE TABLE `portal_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`weekly_email_on` integer DEFAULT true NOT NULL,
	`weekly_email_hour` integer DEFAULT 17 NOT NULL,
	`pulse_on` integer DEFAULT true NOT NULL,
	`pulse_question` text DEFAULT 'How are you feeling about work this month?' NOT NULL,
	`pulse_min_group` integer DEFAULT 5 NOT NULL,
	`exit_survey_on` integer DEFAULT true NOT NULL,
	`pay_day_offset` integer DEFAULT 6 NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `pulse_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`period` text NOT NULL,
	`question` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pulse_questions_period_uq` ON `pulse_questions` (`org_id`,`period`);--> statement-breakpoint
CREATE TABLE `pulse_responders` (
	`question_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	PRIMARY KEY(`question_id`, `scribe_id`),
	FOREIGN KEY (`question_id`) REFERENCES `pulse_questions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `pulse_tallies` (
	`question_id` text NOT NULL,
	`division_id` text NOT NULL,
	`score` integer NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`question_id`, `division_id`, `score`),
	FOREIGN KEY (`question_id`) REFERENCES `pulse_questions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `scribe_photos` (
	`scribe_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`data_url` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `notices` ADD `document_id` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `weekly_email_off` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `scribes` ADD `photo_updated_at` text;