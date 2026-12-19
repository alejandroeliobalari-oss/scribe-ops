-- Credential types with expiry, worker uploads and manager approval (readiness WS3, docs/adr/0057). Additive:
-- existing Requirement Types stay managers-only with no document needed, so nothing changes for current scribes.
ALTER TABLE `requirement_types` ADD `upload_required` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `requirement_types` ADD `worker_may_add` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `scribe_requirements` ADD `source` text DEFAULT 'manager' NOT NULL;--> statement-breakpoint
ALTER TABLE `scribe_requirements` ADD `r2_key` text;--> statement-breakpoint
ALTER TABLE `scribe_requirements` ADD `file_name` text;--> statement-breakpoint
ALTER TABLE `scribe_requirements` ADD `content_type` text;--> statement-breakpoint
ALTER TABLE `scribe_requirements` ADD `size_bytes` integer;--> statement-breakpoint
CREATE TABLE `credential_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`type_id` text NOT NULL,
	`completed_on` text NOT NULL,
	`expires_on` text,
	`r2_key` text,
	`file_name` text,
	`content_type` text,
	`size_bytes` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`reason` text,
	`decided_by` text,
	`decided_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`type_id`) REFERENCES `requirement_types`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE INDEX `credential_submissions_status_idx` ON `credential_submissions` (`org_id`,`status`);--> statement-breakpoint
CREATE INDEX `credential_submissions_scribe_idx` ON `credential_submissions` (`scribe_id`,`type_id`);
