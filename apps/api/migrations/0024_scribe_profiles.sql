CREATE TABLE `scribe_change_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`requested_by` text NOT NULL,
	`changes` text NOT NULL,
	`before` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`decided_by` text,
	`decided_at` text,
	`decision_note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `scribe_change_requests_org_status_idx` ON `scribe_change_requests` (`org_id`,`status`);--> statement-breakpoint
CREATE INDEX `scribe_change_requests_scribe_idx` ON `scribe_change_requests` (`scribe_id`);--> statement-breakpoint
CREATE TABLE `scribe_divisions` (
	`scribe_id` text NOT NULL,
	`division_id` text NOT NULL,
	PRIMARY KEY(`scribe_id`, `division_id`),
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scribe_divisions_division_idx` ON `scribe_divisions` (`division_id`);--> statement-breakpoint
ALTER TABLE `scribes` ADD `phone_hidden` integer DEFAULT false NOT NULL;