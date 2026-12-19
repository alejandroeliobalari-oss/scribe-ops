-- Custom org structure (docs/adr/0055): each company's own Levels and a tree of Nodes, which
-- Sites and managers attach to. Additive: an org gets its Levels (Client > Division, walled by
-- Client) and Nodes from its clients and divisions the first time Roster needs them
-- (structure/service.ts ensureStructure), so nothing changes until someone edits the structure.
CREATE TABLE `org_levels` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`plural` text NOT NULL,
	`position` integer NOT NULL,
	`anchor` text,
	`walls` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
CREATE INDEX `org_levels_org_idx` ON `org_levels` (`org_id`);--> statement-breakpoint
CREATE TABLE `org_nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`level_id` text NOT NULL,
	`parent_id` text,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`level_id`) REFERENCES `org_levels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `org_nodes`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE INDEX `org_nodes_org_idx` ON `org_nodes` (`org_id`);--> statement-breakpoint
CREATE INDEX `org_nodes_parent_idx` ON `org_nodes` (`parent_id`);--> statement-breakpoint
CREATE TABLE `site_nodes` (
	`site_id` text PRIMARY KEY NOT NULL,
	`node_id` text NOT NULL,
	`org_id` text NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`node_id`) REFERENCES `org_nodes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
CREATE INDEX `site_nodes_node_idx` ON `site_nodes` (`node_id`);--> statement-breakpoint
CREATE TABLE `manager_nodes` (
	`user_id` text NOT NULL,
	`node_id` text NOT NULL,
	`org_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `node_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`node_id`) REFERENCES `org_nodes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
CREATE INDEX `manager_nodes_org_idx` ON `manager_nodes` (`org_id`);--> statement-breakpoint
ALTER TABLE `chat_channels` ADD `node_id` text REFERENCES org_nodes(id) ON DELETE cascade;
