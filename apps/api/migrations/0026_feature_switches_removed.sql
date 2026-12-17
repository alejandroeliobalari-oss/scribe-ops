-- Settings > Features removed (docs/adr/0015). Additive: three switch columns, then old choices copied in. feature_flags is left in place, unused.
ALTER TABLE `report_settings` ADD `provider_pulse_on` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `security_settings` ADD `idle_sign_out_on` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `security_settings` ADD `nightly_backups_on` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Settings > Features is gone; every feature is on. Carry the old choices into the switches that remain.
-- Report emails now start off: an org keeps them only where its switch AND the old feature were on.
INSERT OR IGNORE INTO `report_settings` (`org_id`) SELECT DISTINCT `org_id` FROM `feature_flags` WHERE `enabled` = 1 AND `flag` IN ('briefing_email', 'leadership_report', 'provider_pulse');--> statement-breakpoint
UPDATE `report_settings` SET
  `briefing_on` = (`briefing_on` AND `org_id` IN (SELECT `org_id` FROM `feature_flags` WHERE `flag` = 'briefing_email' AND `enabled` = 1)),
  `monthly_report_on` = (`monthly_report_on` AND `org_id` IN (SELECT `org_id` FROM `feature_flags` WHERE `flag` = 'leadership_report' AND `enabled` = 1)),
  `provider_pulse_on` = (`org_id` IN (SELECT `org_id` FROM `feature_flags` WHERE `flag` = 'provider_pulse' AND `enabled` = 1));--> statement-breakpoint
INSERT OR IGNORE INTO `security_settings` (`org_id`) SELECT DISTINCT `org_id` FROM `feature_flags` WHERE `enabled` = 1 AND `flag` IN ('session_controls', 'nightly_backups');--> statement-breakpoint
UPDATE `security_settings` SET
  `idle_sign_out_on` = (`org_id` IN (SELECT `org_id` FROM `feature_flags` WHERE `flag` = 'session_controls' AND `enabled` = 1)),
  `nightly_backups_on` = (`org_id` IN (SELECT `org_id` FROM `feature_flags` WHERE `flag` = 'nightly_backups' AND `enabled` = 1));
