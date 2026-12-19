-- Settings for numbers that used to be fixed in code (docs/adr/0052). Additive.
-- 0058 is taken by the provider portal (PR 98).
CREATE TABLE `org_tunables` (
	`org_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`org_id`, `key`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
