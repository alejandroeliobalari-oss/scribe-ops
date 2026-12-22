-- Owner console for Roster staff (multi-company M5, docs/adr/0071). Additive: new tables only.
-- Staff tables (staff_sessions, invite_codes, invite_code_uses, owner_log) are Roster's own and never
-- part of a company's export or backup. Support tables belong to the company that gave access.
CREATE TABLE `staff_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);--> statement-breakpoint
CREATE TABLE `invite_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`note` text,
	`email` text,
	`max_uses` integer DEFAULT 1 NOT NULL,
	`uses` integer DEFAULT 0 NOT NULL,
	`expires_at` integer,
	`revoked_at` text,
	`created_by_email` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX `invite_codes_code_uq` ON `invite_codes` (`code`);--> statement-breakpoint
CREATE TABLE `invite_code_uses` (
	`id` text PRIMARY KEY NOT NULL,
	`code_id` text NOT NULL REFERENCES invite_codes(id) ON DELETE cascade,
	`email` text NOT NULL,
	`company_name` text NOT NULL,
	`org_id` text REFERENCES orgs(id) ON DELETE set null,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);--> statement-breakpoint
CREATE INDEX `invite_code_uses_code_idx` ON `invite_code_uses` (`code_id`);--> statement-breakpoint
CREATE INDEX `invite_code_uses_org_idx` ON `invite_code_uses` (`org_id`);--> statement-breakpoint
CREATE TABLE `owner_log` (
	`id` text PRIMARY KEY NOT NULL,
	`staff_email` text NOT NULL,
	`staff_name` text NOT NULL,
	`action` text NOT NULL,
	`org_id` text REFERENCES orgs(id) ON DELETE set null,
	`summary` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);--> statement-breakpoint
CREATE INDEX `owner_log_created_idx` ON `owner_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `owner_log_org_idx` ON `owner_log` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `support_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL REFERENCES orgs(id),
	`granted_by_user_id` text REFERENCES users(id) ON DELETE set null,
	`granted_by_name` text NOT NULL,
	`reason` text,
	`ends_at` text NOT NULL,
	`ended_at` text,
	`ended_by_name` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);--> statement-breakpoint
CREATE INDEX `support_grants_org_idx` ON `support_grants` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `support_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL REFERENCES orgs(id),
	`grant_id` text NOT NULL REFERENCES support_grants(id) ON DELETE cascade,
	`staff_email` text NOT NULL,
	`staff_name` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);--> statement-breakpoint
CREATE INDEX `support_sessions_grant_idx` ON `support_sessions` (`grant_id`);--> statement-breakpoint
CREATE TABLE `support_views` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL REFERENCES orgs(id),
	`grant_id` text NOT NULL REFERENCES support_grants(id) ON DELETE cascade,
	`staff_email` text NOT NULL,
	`staff_name` text NOT NULL,
	`path` text NOT NULL,
	`views` integer DEFAULT 1 NOT NULL,
	`first_at` text NOT NULL,
	`last_at` text NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX `support_views_uq` ON `support_views` (`grant_id`,`staff_email`,`path`);--> statement-breakpoint
CREATE INDEX `support_views_org_idx` ON `support_views` (`org_id`,`last_at`);
