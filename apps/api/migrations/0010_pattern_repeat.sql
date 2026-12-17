ALTER TABLE `weekly_patterns` ADD `repeat` text DEFAULT 'weekly' NOT NULL;--> statement-breakpoint
ALTER TABLE `weekly_patterns` ADD `every_weeks` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `weekly_patterns` ADD `month_weeks` text DEFAULT '[]' NOT NULL;