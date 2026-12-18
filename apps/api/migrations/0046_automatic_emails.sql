CREATE TABLE `email_rule_queue` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`rule_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`trigger` text NOT NULL,
	`from_scribe_id` text,
	`to_scribe_id` text,
	`via` text,
	`due_at` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`rule_id`) REFERENCES `email_rules`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `email_rule_queue_due_idx` ON `email_rule_queue` (`due_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `email_rule_queue_once` ON `email_rule_queue` (`rule_id`,`shift_id`,`trigger`,`due_at`);--> statement-breakpoint
CREATE TABLE `email_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`trigger` text NOT NULL,
	`days_before` integer,
	`shift_state` text DEFAULT 'any' NOT NULL,
	`conditions` text DEFAULT '{}' NOT NULL,
	`template_id` text,
	`recipients` text DEFAULT '[]' NOT NULL,
	`extra_emails` text DEFAULT '[]' NOT NULL,
	`delay_hours` integer DEFAULT 0 NOT NULL,
	`starter_key` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`template_id`) REFERENCES `email_templates`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `email_rules_org_idx` ON `email_rules` (`org_id`,`trigger`);--> statement-breakpoint
ALTER TABLE `email_settings` ADD `rules_seeded_at` text;--> statement-breakpoint
ALTER TABLE `providers` ADD `team_emails` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
UPDATE `email_templates` SET `body` = 'Hi {{provider.name}},

Your shift on {{shift.date}}, {{shift.time}} at {{site.name}} doesn''t have a scribe at the moment because of {{open.reason}}. We''re working on covering it and will let you know as soon as a scribe is confirmed.

Thanks,
{{admin.name}}' WHERE `system_key` = 'provider_unfilled' AND `body` = 'Hi {{provider.name}},

Your shift on {{shift.date}}, {{shift.time}} at {{site.name}} doesn''t have a scribe at the moment. We''re working on covering it and will let you know as soon as a scribe is confirmed.

Thanks,
{{admin.name}}';