CREATE TABLE `report_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`briefing_on` integer DEFAULT true NOT NULL,
	`briefing_hour` integer DEFAULT 7 NOT NULL,
	`monthly_report_on` integer DEFAULT true NOT NULL,
	`monthly_recipients` text DEFAULT 'account_managers_and_senior_chiefs' NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
