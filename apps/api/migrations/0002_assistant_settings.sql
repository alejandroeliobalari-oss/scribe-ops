CREATE TABLE `assistant_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`lda_request_every_weeks` integer DEFAULT 4 NOT NULL,
	`lda_request_days_before` integer DEFAULT 14 NOT NULL,
	`lda_requests_enabled` integer DEFAULT true NOT NULL,
	`inbox_enabled` integer DEFAULT true NOT NULL,
	`inbox_cursor` integer,
	`last_inbox_run_at` text,
	`last_inbox_error` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
