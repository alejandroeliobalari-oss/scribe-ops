CREATE TABLE `sheet_links` (
	`source_id` text NOT NULL,
	`org_id` text NOT NULL,
	`entity_id` text NOT NULL,
	`match_key` text NOT NULL,
	`in_sheet` integer DEFAULT true NOT NULL,
	`last_seen_at` text NOT NULL,
	PRIMARY KEY(`source_id`, `entity_id`),
	FOREIGN KEY (`source_id`) REFERENCES `sheet_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sheet_links_org_idx` ON `sheet_links` (`org_id`);--> statement-breakpoint
CREATE TABLE `sheet_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`target` text NOT NULL,
	`spreadsheet_id` text NOT NULL,
	`spreadsheet_title` text NOT NULL,
	`sheet_id` integer NOT NULL,
	`sheet_title` text NOT NULL,
	`header_row` integer DEFAULT 1 NOT NULL,
	`mapping` text NOT NULL,
	`last_applied_at` text,
	`last_applied_by` text,
	`last_result` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`last_applied_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sheet_sources_org_target_uq` ON `sheet_sources` (`org_id`,`target`);