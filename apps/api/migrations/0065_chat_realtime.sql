-- Realtime chat (docs/adr/0060). Additive: a running number per channel for every message, the
-- sender's send key so a retried send is never saved twice, and each person's read place by number.
ALTER TABLE `chat_messages` ADD `seq` integer;--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `send_key` text;--> statement-breakpoint
ALTER TABLE `chat_channels` ADD `last_seq` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `chat_reads` ADD `last_read_seq` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `chat_messages` SET `seq` = r.rn FROM (SELECT `id`, row_number() OVER (PARTITION BY `channel_id` ORDER BY `created_at`, `id`) AS rn FROM `chat_messages`) AS r WHERE `chat_messages`.`id` = r.`id`;--> statement-breakpoint
UPDATE `chat_channels` SET `last_seq` = COALESCE((SELECT max(`seq`) FROM `chat_messages` WHERE `channel_id` = `chat_channels`.`id`), 0);--> statement-breakpoint
UPDATE `chat_reads` SET `last_read_seq` = COALESCE((SELECT max(`seq`) FROM `chat_messages` WHERE `channel_id` = `chat_reads`.`channel_id` AND `created_at` <= `chat_reads`.`last_read_at`), 0) WHERE `last_read_at` IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `chat_messages_seq_uq` ON `chat_messages` (`channel_id`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `chat_messages_send_key_uq` ON `chat_messages` (`channel_id`,`author_user_id`,`send_key`);
