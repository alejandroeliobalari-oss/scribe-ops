-- Company records, addresses and sign-in (multi-company M1, docs/adr/0067).
-- orgs grows an address (slug), a status, who started it, logo, brand colour and a sign-in rule.
-- One email may now belong to several companies: users and scribes are unique per (org, email).
ALTER TABLE `orgs` ADD `slug` text;--> statement-breakpoint
ALTER TABLE `orgs` ADD `status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE `orgs` ADD `created_by_user_id` text;--> statement-breakpoint
ALTER TABLE `orgs` ADD `logo_key` text;--> statement-breakpoint
ALTER TABLE `orgs` ADD `brand_color` text;--> statement-breakpoint
ALTER TABLE `orgs` ADD `sign_in_domains` text;--> statement-breakpoint
-- The first company (ScribeAmerica on the live site) gets the address "scribeamerica"; any others
-- get one from their id. Nothing reads the slug until ROSTER_DOMAIN is set.
UPDATE `orgs` SET `slug` = 'scribeamerica' WHERE `id` = (SELECT `id` FROM `orgs` ORDER BY `created_at`, `id` LIMIT 1);--> statement-breakpoint
UPDATE `orgs` SET `slug` = lower(replace(`id`, '_', '-')) WHERE `slug` IS NULL;--> statement-breakpoint
-- Sign-in rule = scribeamerica.com, but only where every manager and Scribe already uses that
-- domain, so no one who signs in today is locked out.
UPDATE `orgs` SET `sign_in_domains` = '["scribeamerica.com"]'
WHERE `slug` = 'scribeamerica'
  AND NOT EXISTS (SELECT 1 FROM `users` u WHERE u.`org_id` = `orgs`.`id` AND u.`role` NOT IN ('client', 'provider') AND u.`removed_at` IS NULL AND lower(u.`email`) NOT LIKE '%@scribeamerica.com')
  AND NOT EXISTS (SELECT 1 FROM `scribes` s WHERE s.`org_id` = `orgs`.`id` AND lower(s.`work_email`) NOT LIKE '%@scribeamerica.com')
  AND EXISTS (SELECT 1 FROM `users` u WHERE u.`org_id` = `orgs`.`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `orgs_slug_uq` ON `orgs` (`slug`);--> statement-breakpoint
DROP INDEX IF EXISTS `users_email_uq`;--> statement-breakpoint
CREATE UNIQUE INDEX `users_org_email_uq` ON `users` (`org_id`,`email`);--> statement-breakpoint
CREATE INDEX `users_email_idx` ON `users` (`email`);--> statement-breakpoint
DROP INDEX IF EXISTS `scribes_work_email_uq`;--> statement-breakpoint
CREATE UNIQUE INDEX `scribes_org_work_email_uq` ON `scribes` (`org_id`,`work_email`);--> statement-breakpoint
CREATE INDEX `scribes_work_email_idx` ON `scribes` (`work_email`);--> statement-breakpoint
CREATE TABLE `auth_handoffs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`user_id` text REFERENCES users(id) ON DELETE cascade,
	`org_id` text REFERENCES orgs(id) ON DELETE cascade,
	`identity` text,
	`next` text,
	`expires_at` integer NOT NULL,
	`used_at` integer
);--> statement-breakpoint
CREATE INDEX `auth_handoffs_expires_idx` ON `auth_handoffs` (`expires_at`);
