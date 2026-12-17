CREATE TABLE `backup_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`trigger` text NOT NULL,
	`status` text NOT NULL,
	`object_key` text,
	`size_bytes` integer,
	`tables` integer,
	`rows` integer,
	`error` text,
	`started_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `backup_runs_started_idx` ON `backup_runs` (`started_at`);--> statement-breakpoint
CREATE TABLE `feature_flags` (
	`org_id` text NOT NULL,
	`flag` text NOT NULL,
	`division_id` text DEFAULT '' NOT NULL,
	`enabled` integer NOT NULL,
	`updated_by` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`org_id`, `flag`, `division_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `ops_errors` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text,
	`where` text NOT NULL,
	`message` text NOT NULL,
	`signature` text NOT NULL,
	`count` integer DEFAULT 1 NOT NULL,
	`first_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`last_at` text NOT NULL,
	`alerted_at` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ops_errors_sig_uq` ON `ops_errors` (`signature`);--> statement-breakpoint
CREATE INDEX `ops_errors_org_last_idx` ON `ops_errors` (`org_id`,`last_at`);--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `security_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`idle_timeout_minutes` integer DEFAULT 60 NOT NULL,
	`retention` text DEFAULT '{}' NOT NULL,
	`alert_email` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `sessions` ADD `created_at` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `last_seen_at` integer;--> statement-breakpoint
ALTER TABLE `sessions` ADD `device` text;