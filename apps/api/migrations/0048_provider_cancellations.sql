ALTER TABLE `closures` ADD `notice_at` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `cancel_reason` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `cancel_notice_at` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `cancelled_at` text;