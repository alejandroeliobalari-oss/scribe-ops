-- Chat drafts and saved messages (docs/adr/0063). Additive.
-- A half-written message per person per chat, so it follows them between their phone and computer.
-- Only text that passed the patient information check is ever stored here.
CREATE TABLE `chat_drafts` (
	`user_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`org_id` text NOT NULL,
	`body` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `channel_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`channel_id`) REFERENCES `chat_channels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Messages a person saved for later. Private to them.
CREATE TABLE `chat_saved` (
	`user_id` text NOT NULL,
	`message_id` text NOT NULL,
	`org_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`saved_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `message_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `chat_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`channel_id`) REFERENCES `chat_channels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `chat_saved_user_idx` ON `chat_saved` (`user_id`,`saved_at`);
--> statement-breakpoint
CREATE INDEX `chat_messages_author_idx` ON `chat_messages` (`author_user_id`,`created_at`);
