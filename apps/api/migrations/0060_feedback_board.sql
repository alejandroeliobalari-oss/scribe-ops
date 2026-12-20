-- Report a problem goes to the public feedback board (docs/adr/0055). Additive.
-- Reports sent before this change were GitHub issues or Tasks; they are marked failed so the
-- hourly retry never sends them (they were written before the form said it posts publicly).
ALTER TABLE `problem_reports` ADD `board_status` text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE `problem_reports` ADD `scoped` text;--> statement-breakpoint
ALTER TABLE `problem_reports` ADD `board_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `problem_reports` ADD `board_sent_at` text;--> statement-breakpoint
ALTER TABLE `problem_reports` ADD `board_error` text;--> statement-breakpoint
UPDATE `problem_reports` SET `board_status` = 'failed', `board_error` = 'sent before the feedback board';--> statement-breakpoint
CREATE INDEX `problem_reports_board_idx` ON `problem_reports` (`board_status`,`created_at`);
