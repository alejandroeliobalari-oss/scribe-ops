CREATE TABLE `sheet_links` (
	`source_id` text NOT NULL,
	`sheet_id` integer NOT NULL,
	`org_id` text NOT NULL,
	`target` text NOT NULL,
	`entity_id` text NOT NULL,
	`match_key` text NOT NULL,
	`in_sheet` integer DEFAULT true NOT NULL,
	`last_seen_at` text NOT NULL,
	PRIMARY KEY(`source_id`, `sheet_id`, `target`, `entity_id`),
	FOREIGN KEY (`source_id`) REFERENCES `sheet_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sheet_links_org_idx` ON `sheet_links` (`org_id`,`target`);--> statement-breakpoint
CREATE TABLE `sheet_provenance` (
	`org_id` text NOT NULL,
	`target` text NOT NULL,
	`entity_id` text NOT NULL,
	`field` text NOT NULL,
	`value` text NOT NULL,
	`source_id` text NOT NULL,
	`spreadsheet_id` text NOT NULL,
	`spreadsheet_title` text NOT NULL,
	`sheet_id` integer NOT NULL,
	`sheet_title` text NOT NULL,
	`cell` text NOT NULL,
	`applied_at` text NOT NULL,
	PRIMARY KEY(`target`, `entity_id`, `field`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `sheet_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sheet_provenance_org_idx` ON `sheet_provenance` (`org_id`);--> statement-breakpoint
CREATE TABLE `sheet_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`spreadsheet_id` text NOT NULL,
	`title` text NOT NULL,
	`excluded_sheet_ids` text DEFAULT '[]' NOT NULL,
	`last_checked_at` text,
	`last_applied_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sheet_sources_org_spreadsheet_uq` ON `sheet_sources` (`org_id`,`spreadsheet_id`);--> statement-breakpoint
CREATE TABLE `sheet_tab_readings` (
	`source_id` text NOT NULL,
	`sheet_id` integer NOT NULL,
	`org_id` text NOT NULL,
	`signature` text NOT NULL,
	`reading` text NOT NULL,
	`read_at` text NOT NULL,
	PRIMARY KEY(`source_id`, `sheet_id`),
	FOREIGN KEY (`source_id`) REFERENCES `sheet_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
