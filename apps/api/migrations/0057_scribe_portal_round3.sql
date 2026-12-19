CREATE TABLE `shift_check_outs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`issues` text DEFAULT '[]' NOT NULL,
	`note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shift_check_outs_uq` ON `shift_check_outs` (`shift_id`,`scribe_id`);--> statement-breakpoint
CREATE INDEX `shift_check_outs_org_idx` ON `shift_check_outs` (`org_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `kudos` ADD `from_scribe_id` text REFERENCES scribes(id);--> statement-breakpoint
ALTER TABLE `kudos` ADD `hidden_at` text;--> statement-breakpoint
ALTER TABLE `kudos` ADD `hidden_by` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `scribes` ADD `more_hours` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `badge` text;