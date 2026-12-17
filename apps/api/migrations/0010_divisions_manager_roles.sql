CREATE TABLE `divisions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `manager_divisions` (
	`user_id` text NOT NULL,
	`division_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `division_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `providers` ADD `division_id` text REFERENCES divisions(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `created_by` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `users` ADD `removed_at` text;--> statement-breakpoint
-- Roles split by docs/adr/0011: the existing Admin (Ale) becomes the Senior Chief Scribe.
UPDATE `users` SET `role` = 'senior_chief' WHERE `role` = 'admin';
