CREATE TABLE `chart_audits` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`audited_on` text NOT NULL,
	`score` real NOT NULL,
	`charts` integer,
	`provider_id` text,
	`note` text,
	`auditor_user_id` text,
	`auditor_name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`auditor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `chart_audits_scribe_idx` ON `chart_audits` (`org_id`,`scribe_id`,`audited_on`);--> statement-breakpoint
CREATE TABLE `coaching_goals` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`goal` text NOT NULL,
	`follow_up_on` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`outcome` text,
	`owner_user_id` text,
	`owner_name` text NOT NULL,
	`closed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `coaching_goals_org_idx` ON `coaching_goals` (`org_id`,`status`,`follow_up_on`);--> statement-breakpoint
CREATE INDEX `coaching_goals_scribe_idx` ON `coaching_goals` (`scribe_id`);--> statement-breakpoint
CREATE TABLE `departed_cleanups` (
	`scribe_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`fields` text NOT NULL,
	`removed_at` text NOT NULL,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `people_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`cleanup_months` integer DEFAULT 6 NOT NULL,
	`quality_scale` text DEFAULT 'percent' NOT NULL,
	`quality_target` real DEFAULT 90 NOT NULL,
	`training_weeks` integer DEFAULT 3 NOT NULL,
	`recruiting_weeks` integer DEFAULT 4 NOT NULL,
	`hours_per_scribe` integer DEFAULT 32 NOT NULL,
	`signoffs_for_solo` integer DEFAULT 3 NOT NULL,
	`signoff_items` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `provider_scribe_ratings` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`week` text NOT NULL,
	`rating` integer NOT NULL,
	`comment` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_scribe_rating_uq` ON `provider_scribe_ratings` (`provider_id`,`scribe_id`,`week`);--> statement-breakpoint
CREATE INDEX `provider_scribe_ratings_scribe_idx` ON `provider_scribe_ratings` (`org_id`,`scribe_id`);--> statement-breakpoint
CREATE TABLE `trainers` (
	`scribe_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`max_trainees` integer DEFAULT 1 NOT NULL,
	`days` text DEFAULT '[]' NOT NULL,
	`note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `training_signoffs` (
	`shift_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`trainee_scribe_id` text NOT NULL,
	`items` text NOT NULL,
	`note` text,
	`signed_by_user_id` text,
	`signed_by_name` text NOT NULL,
	`signed_at` text NOT NULL,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`trainee_scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`signed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `training_signoffs_trainee_idx` ON `training_signoffs` (`org_id`,`trainee_scribe_id`);