CREATE TABLE `call_outs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`date` text NOT NULL,
	`reason` text,
	`status` text NOT NULL,
	`prompted_at` text,
	`attested_at` text,
	`decided_by` text,
	`decided_at` text,
	`time_off_request_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`time_off_request_id`) REFERENCES `time_off_requests`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `call_outs_org_status_idx` ON `call_outs` (`org_id`,`status`);--> statement-breakpoint
CREATE INDEX `call_outs_scribe_idx` ON `call_outs` (`scribe_id`,`date`);--> statement-breakpoint
CREATE TABLE `claim_log` (
	`org_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`week_of` text NOT NULL,
	`had_incentive` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`shift_id`, `scribe_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `claim_log_scribe_week_idx` ON `claim_log` (`scribe_id`,`week_of`);--> statement-breakpoint
CREATE TABLE `coverage_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`score` integer NOT NULL,
	`reasons` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'proposed' NOT NULL,
	`created_by` text,
	`decided_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `coverage_drafts_org_status_idx` ON `coverage_drafts` (`org_id`,`status`);--> statement-breakpoint
CREATE INDEX `coverage_drafts_shift_idx` ON `coverage_drafts` (`shift_id`);--> statement-breakpoint
CREATE TABLE `coverage_log` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`kind` text NOT NULL,
	`user_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `coverage_log_shift_idx` ON `coverage_log` (`shift_id`,`kind`);--> statement-breakpoint
CREATE INDEX `coverage_log_org_created_idx` ON `coverage_log` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `coverage_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`escalation_on` integer DEFAULT true NOT NULL,
	`reannounce_after_hours` integer DEFAULT 24 NOT NULL,
	`alert_chief_after_hours` integer DEFAULT 48 NOT NULL,
	`urgent_within_hours` integer DEFAULT 48 NOT NULL,
	`fair_claim_limit` integer DEFAULT 3,
	`fair_claim_bonus_only` integer DEFAULT true NOT NULL,
	`digest_on` integer DEFAULT false NOT NULL,
	`digest_hour` integer DEFAULT 7 NOT NULL,
	`digest_days` integer DEFAULT 7 NOT NULL,
	`standby_on` integer DEFAULT true NOT NULL,
	`swaps_on` integer DEFAULT true NOT NULL,
	`call_outs_on` integer DEFAULT true NOT NULL,
	`call_out_prompt_minutes` integer DEFAULT 30 NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `provider_scribe_prefs` (
	`org_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`kind` text NOT NULL,
	`note` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`provider_id`, `scribe_id`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `provider_scribe_prefs_org_idx` ON `provider_scribe_prefs` (`org_id`);--> statement-breakpoint
CREATE TABLE `shift_swaps` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`from_scribe_id` text NOT NULL,
	`from_shift_id` text NOT NULL,
	`to_scribe_id` text NOT NULL,
	`to_shift_id` text NOT NULL,
	`status` text NOT NULL,
	`note` text,
	`decided_by` text,
	`decided_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `shift_swaps_org_status_idx` ON `shift_swaps` (`org_id`,`status`);--> statement-breakpoint
CREATE TABLE `standby` (
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`date` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`scribe_id`, `date`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `standby_org_date_idx` ON `standby` (`org_id`,`date`);