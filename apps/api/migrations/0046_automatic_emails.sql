ALTER TABLE `email_settings` ADD `provider_open_notices_on` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `email_settings` ADD `open_notice_timing` text DEFAULT 'right_away' NOT NULL;--> statement-breakpoint
ALTER TABLE `email_settings` ADD `open_notice_days` integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE `email_settings` ADD `still_open_reminder_on` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `email_settings` ADD `still_open_reminder_days` integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE `email_settings` ADD `coverage_found_on` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `email_settings` ADD `assign_emails_on` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `email_settings` ADD `released_emails_on` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `email_settings` ADD `scribe_email_days` integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE `email_settings` ADD `provider_team_copies_on` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `providers` ADD `team_emails` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
UPDATE `email_settings` SET `provider_open_notices_on` = `provider_notices_on`;--> statement-breakpoint
UPDATE `email_templates` SET `body` = 'Hi {{provider.name}},

Your shift on {{shift.date}}, {{shift.time}} at {{site.name}} doesn''t have a scribe at the moment because of {{open.reason}}. We''re working on covering it and will let you know as soon as a scribe is confirmed.

Thanks,
{{admin.name}}' WHERE `system_key` = 'provider_unfilled' AND `body` = 'Hi {{provider.name}},

Your shift on {{shift.date}}, {{shift.time}} at {{site.name}} doesn''t have a scribe at the moment. We''re working on covering it and will let you know as soon as a scribe is confirmed.

Thanks,
{{admin.name}}';