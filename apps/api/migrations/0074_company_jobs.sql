-- Jobs for many companies (multi-company M3, docs/adr/0069). Additive: job runs record which
-- companies they worked on, and per-company loops keep a cursor so a run takes one slice of
-- companies when there are more than JOB_ORGS_PER_RUN. Nothing changes while there are fewer.
ALTER TABLE `job_runs` ADD `last_org_count` integer;--> statement-breakpoint
ALTER TABLE `job_runs` ADD `orgs_total` integer;--> statement-breakpoint
ALTER TABLE `job_runs` ADD `last_orgs` text;--> statement-breakpoint
CREATE TABLE `job_org_cursors` (
	`loop` text PRIMARY KEY NOT NULL,
	`after_org_id` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
-- Per-company keys (docs/adr/0069). A Gmail message id is only unique within one mailbox, so the
-- assistant's "already read" list and its Suggestions are keyed by company as well.
DROP INDEX `suggestions_message_kind_uq`;--> statement-breakpoint
CREATE UNIQUE INDEX `suggestions_message_kind_uq` ON `suggestions` (`org_id`,`gmail_message_id`,`kind`);--> statement-breakpoint
CREATE TABLE `processed_emails_new` (
	`gmail_message_id` text NOT NULL,
	`org_id` text NOT NULL,
	`outcome` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`org_id`, `gmail_message_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
INSERT INTO `processed_emails_new` (`gmail_message_id`, `org_id`, `outcome`, `created_at`) SELECT `gmail_message_id`, `org_id`, `outcome`, `created_at` FROM `processed_emails`;--> statement-breakpoint
DROP TABLE `processed_emails`;--> statement-breakpoint
ALTER TABLE `processed_emails_new` RENAME TO `processed_emails`;
