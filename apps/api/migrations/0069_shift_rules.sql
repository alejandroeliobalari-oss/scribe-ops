-- Shift rules (readiness WS5, docs/adr/0064). Additive: an org with no rows keeps Roster's
-- defaults (provider language and gender block pickups and warn managers), so nothing changes
-- until someone publishes their own list in Settings > Shift rules.
CREATE TABLE `shift_rule_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`number` integer NOT NULL,
	`status` text NOT NULL,
	`rules` text NOT NULL,
	`published_at` text,
	`published_by` text,
	`published_by_name` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`published_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shift_rule_version_uq` ON `shift_rule_versions` (`org_id`,`number`);
--> statement-breakpoint
CREATE INDEX `shift_rule_versions_org_idx` ON `shift_rule_versions` (`org_id`,`status`);
