PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_chart_audits` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scribe_id` text NOT NULL,
	`audited_on` text NOT NULL,
	`score` real,
	`charts` integer,
	`counts` text DEFAULT '{}' NOT NULL,
	`deficiencies` integer DEFAULT 0 NOT NULL,
	`provider_id` text,
	`note` text,
	`auditor_user_id` text,
	`auditor_name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`scribe_id`) REFERENCES `scribes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`auditor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_chart_audits`("id", "org_id", "scribe_id", "audited_on", "score", "charts", "counts", "deficiencies", "provider_id", "note", "auditor_user_id", "auditor_name", "created_at") SELECT "id", "org_id", "scribe_id", "audited_on", "score", "charts", '{}', 0, "provider_id", "note", "auditor_user_id", "auditor_name", "created_at" FROM `chart_audits`;--> statement-breakpoint
DROP TABLE `chart_audits`;--> statement-breakpoint
ALTER TABLE `__new_chart_audits` RENAME TO `chart_audits`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `chart_audits_scribe_idx` ON `chart_audits` (`org_id`,`scribe_id`,`audited_on`);