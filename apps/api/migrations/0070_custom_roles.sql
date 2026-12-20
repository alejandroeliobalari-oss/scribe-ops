-- Custom roles (readiness WS2, docs/adr/0065). Roles become org data: a name, a set of
-- permissions and a reach. Additive: an org with no rows here uses the three built-in manager
-- roles with ScribeAmerica's grants, so nothing changes until someone edits a role. A row with
-- `builtin` set overrides that built-in's name and permissions; other rows are custom roles.
-- users.role still holds the manager kind (kindOfRole) for scoping; users.role_id names a custom role.
CREATE TABLE `org_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`builtin` text,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`permissions` text DEFAULT '[]' NOT NULL,
	`reach` text DEFAULT 'assigned' NOT NULL,
	`updated_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE INDEX `org_roles_org_idx` ON `org_roles` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `org_roles_builtin_uq` ON `org_roles` (`org_id`,`builtin`);--> statement-breakpoint
ALTER TABLE `users` ADD `role_id` text REFERENCES org_roles(id) ON DELETE set null;
