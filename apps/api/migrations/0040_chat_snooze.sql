ALTER TABLE `chat_reads` ADD `snoozed_until` text;--> statement-breakpoint
ALTER TABLE `chat_reads` ADD `mentions_through` integer DEFAULT true NOT NULL;