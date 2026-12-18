-- Client logins (docs/adr/0036): a read-only login for someone at a Client, who sees only that Client's metrics.
ALTER TABLE `users` ADD `client_id` text REFERENCES clients(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `users_client_idx` ON `users` (`client_id`);
