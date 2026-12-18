ALTER TABLE `rule_inboxes` ADD `chat_cursor` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `chat_message_id` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `ai_review` integer DEFAULT false NOT NULL;