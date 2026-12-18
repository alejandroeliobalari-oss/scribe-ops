ALTER TABLE `tasks` ADD `due_time` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `assigned_to` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `assigned_by` text REFERENCES users(id);--> statement-breakpoint
CREATE INDEX `tasks_assigned_idx` ON `tasks` (`assigned_to`);