CREATE TABLE `client_concerns` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`client_id` text NOT NULL,
	`title` text NOT NULL,
	`details` text,
	`raised_on` text NOT NULL,
	`provider_id` text,
	`owner_id` text,
	`due_on` text,
	`status` text DEFAULT 'open' NOT NULL,
	`resolution` text,
	`shared_resolution` text,
	`resolved_on` text,
	`source` text DEFAULT 'manager' NOT NULL,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `client_concerns_client_idx` ON `client_concerns` (`org_id`,`client_id`,`status`);--> statement-breakpoint
CREATE TABLE `client_meetings` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`client_id` text NOT NULL,
	`met_on` text NOT NULL,
	`kind` text DEFAULT 'meeting' NOT NULL,
	`attendees` text,
	`notes` text NOT NULL,
	`follow_up_on` text,
	`follow_up` text,
	`task_id` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `client_meetings_client_idx` ON `client_meetings` (`org_id`,`client_id`,`met_on`);--> statement-breakpoint
CREATE TABLE `client_pipeline` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`client_id` text NOT NULL,
	`provider_name` text NOT NULL,
	`specialty` text,
	`site_id` text,
	`division_id` text,
	`wanted_from` text,
	`notes` text,
	`stage` text DEFAULT 'requested' NOT NULL,
	`stage_dates` text DEFAULT '{}' NOT NULL,
	`stage_on` text NOT NULL,
	`provider_id` text,
	`source` text DEFAULT 'manager' NOT NULL,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `client_pipeline_client_idx` ON `client_pipeline` (`org_id`,`client_id`,`stage`);--> statement-breakpoint
ALTER TABLE `clients` ADD `renewal_on` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `next_review_on` text;