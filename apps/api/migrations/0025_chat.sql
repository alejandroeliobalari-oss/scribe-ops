-- Chat (docs/adr/0024). Additive only: new tables, nothing changed.
CREATE TABLE `chat_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`division_id` text,
	`managers_only` integer DEFAULT false NOT NULL,
	`unique_key` text,
	`created_by` text,
	`archived_at` text,
	`last_message_at` text,
	`last_message_preview` text,
	`last_message_author` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_channels_key_uq` ON `chat_channels` (`org_id`,`unique_key`);--> statement-breakpoint
CREATE INDEX `chat_channels_org_idx` ON `chat_channels` (`org_id`,`kind`);--> statement-breakpoint
CREATE TABLE `chat_members` (
	`channel_id` text NOT NULL,
	`user_id` text NOT NULL,
	PRIMARY KEY(`channel_id`, `user_id`),
	FOREIGN KEY (`channel_id`) REFERENCES `chat_channels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chat_members_user_idx` ON `chat_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `chat_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`author_user_id` text,
	`author_name` text NOT NULL,
	`author_role` text NOT NULL,
	`body` text,
	`shift_id` text,
	`dedupe_key` text,
	`pinned_at` text,
	`pinned_by` text,
	`removed_at` text,
	`removed_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`channel_id`) REFERENCES `chat_channels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`pinned_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `chat_messages_channel_idx` ON `chat_messages` (`channel_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `chat_messages_dedupe_uq` ON `chat_messages` (`org_id`,`dedupe_key`);--> statement-breakpoint
CREATE TABLE `chat_reads` (
	`channel_id` text NOT NULL,
	`user_id` text NOT NULL,
	`last_read_at` text,
	`muted` integer DEFAULT false NOT NULL,
	`alert_pending` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`channel_id`, `user_id`),
	FOREIGN KEY (`channel_id`) REFERENCES `chat_channels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
