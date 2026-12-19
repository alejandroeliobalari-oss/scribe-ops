CREATE TABLE `client_coverage_asks` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`client_id` text NOT NULL,
	`kind` text NOT NULL,
	`provider_id` text,
	`provider_name` text,
	`specialty` text,
	`site_id` text,
	`from_date` text NOT NULL,
	`to_date` text,
	`notes` text,
	`status` text DEFAULT 'received' NOT NULL,
	`status_note` text,
	`status_by_hand` integer DEFAULT false NOT NULL,
	`pipeline_id` text,
	`task_id` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`pipeline_id`) REFERENCES `client_pipeline`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `client_coverage_asks_client_idx` ON `client_coverage_asks` (`org_id`,`client_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `client_login_prefs` (
	`user_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`welcomed_at` text,
	`monthly_email` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `client_monthly_emails` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`client_id` text NOT NULL,
	`month` text NOT NULL,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`by_ai` integer DEFAULT false NOT NULL,
	`sent_at` text,
	`sent_by` text,
	`sent_to` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sent_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `client_monthly_emails_uq` ON `client_monthly_emails` (`client_id`,`month`);--> statement-breakpoint
CREATE INDEX `client_monthly_emails_org_idx` ON `client_monthly_emails` (`org_id`,`month`);--> statement-breakpoint
CREATE TABLE `client_satisfaction` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`client_id` text NOT NULL,
	`user_id` text NOT NULL,
	`quarter` text NOT NULL,
	`score` integer,
	`comment` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `client_satisfaction_user_quarter_uq` ON `client_satisfaction` (`user_id`,`quarter`);--> statement-breakpoint
CREATE INDEX `client_satisfaction_client_idx` ON `client_satisfaction` (`org_id`,`client_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `clients` ADD `monthly_email_auto` integer DEFAULT false NOT NULL;