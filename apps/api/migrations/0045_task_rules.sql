CREATE TABLE `rule_inboxes` (
	`user_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`email` text,
	`refresh_token_enc` text,
	`access_token` text,
	`access_token_expires_at` integer,
	`cursor` integer,
	`history_id` text,
	`last_run_at` text,
	`last_error` text,
	`connected_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `task_rule_hits` (
	`rule_id` text NOT NULL,
	`key` text NOT NULL,
	`acted` integer DEFAULT true NOT NULL,
	`outcome` text DEFAULT 'task' NOT NULL,
	`used_ai` integer DEFAULT false NOT NULL,
	`task_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`rule_id`, `key`),
	FOREIGN KEY (`rule_id`) REFERENCES `task_rules`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `task_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`trigger` text NOT NULL,
	`conditions` text NOT NULL,
	`task` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`kind` text DEFAULT 'rule' NOT NULL,
	`primed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_rules_org_owner_idx` ON `task_rules` (`org_id`,`owner_user_id`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `rule_id` text;