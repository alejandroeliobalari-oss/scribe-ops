-- The client wall (docs/adr/0035): Divisions belong to a Client, Senior Chief Scribes can be
-- limited to some Clients, and each Client gets a home chat.
ALTER TABLE `divisions` ADD `client_id` text REFERENCES clients(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `chat_channels` ADD `client_id` text REFERENCES clients(id) ON DELETE cascade;--> statement-breakpoint
CREATE TABLE `manager_clients` (
	`user_id` text NOT NULL,
	`client_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `client_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `divisions_client_idx` ON `divisions` (`client_id`);
