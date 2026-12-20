-- Training steps (readiness WS4, docs/adr/0057). Additive: each company's onboarding becomes an
-- ordered list of steps per path, kept in versions. Paths are seeded per org on first use, from
-- what Roster did before, so nothing changes until someone edits them.
CREATE TABLE `training_paths` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `training_paths_org_idx` ON `training_paths` (`org_id`);
--> statement-breakpoint
CREATE TABLE `training_path_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`path_id` text NOT NULL,
	`number` integer NOT NULL,
	`status` text NOT NULL,
	`steps` text NOT NULL,
	`published_at` text,
	`published_by` text,
	`published_by_name` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`path_id`) REFERENCES `training_paths`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`published_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `training_path_version_uq` ON `training_path_versions` (`path_id`,`number`);
--> statement-breakpoint
CREATE INDEX `training_path_versions_org_idx` ON `training_path_versions` (`org_id`,`path_id`,`status`);
--> statement-breakpoint
ALTER TABLE `first_week_checklists` ADD `path_id` text;
--> statement-breakpoint
ALTER TABLE `first_week_checklists` ADD `version_id` text;
--> statement-breakpoint
CREATE INDEX `first_week_version_idx` ON `first_week_checklists` (`version_id`);
