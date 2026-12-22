-- First-run setup (multi-company M4, docs/adr/0072): one row per company that signed up through
-- "Start Roster for your team". No row = the company was here before sign-up existed, so
-- ScribeAmerica never sees a setup checklist.
CREATE TABLE `company_setup` (
	`org_id` text PRIMARY KEY NOT NULL,
	`marks` text DEFAULT '{}' NOT NULL,
	`finished_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
