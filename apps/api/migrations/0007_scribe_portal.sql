ALTER TABLE `email_settings` ADD `pickup_emails_on` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `scribes` ADD `solo_from` text;--> statement-breakpoint
ALTER TABLE `scribes` ADD `on_probation` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `shifts` ADD `posted_at` text;