ALTER TABLE `shifts` ADD `pattern_starts_at` text;--> statement-breakpoint
CREATE UNIQUE INDEX `shifts_pattern_slot_uq` ON `shifts` (`pattern_id`,`pattern_starts_at`);