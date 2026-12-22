-- Per-company settings, messaging numbers and names (multi-company M6, docs/adr/0073). Additive.
-- Notices can go out under a sender name; null keeps the connected Gmail account's own name.
ALTER TABLE `orgs` ADD `notice_sender_name` text;--> statement-breakpoint
-- The logo image, as a data URL (small, resized in the browser). orgs.logo_key is its version.
CREATE TABLE `company_logos` (
	`org_id` text PRIMARY KEY NOT NULL REFERENCES orgs(id) ON DELETE cascade,
	`data_url` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);--> statement-breakpoint
-- A company's own text and WhatsApp numbers. No row (or null) = it uses Roster's shared numbers.
CREATE TABLE `company_numbers` (
	`org_id` text PRIMARY KEY NOT NULL REFERENCES orgs(id) ON DELETE cascade,
	`sms_number` text,
	`whatsapp_phone_number_id` text,
	`whatsapp_number` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX `company_numbers_sms_uq` ON `company_numbers` (`sms_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `company_numbers_wa_uq` ON `company_numbers` (`whatsapp_phone_number_id`);--> statement-breakpoint
-- Which number an offer text went out from, so a YES is matched on both ends. Null = the shared number.
ALTER TABLE `sms_offers` ADD `from_number` text;--> statement-breakpoint
-- The first company was named by a placeholder when it was made. Emails and sign-in pages show the
-- name now, so give it its real one, unless someone already changed it.
UPDATE `orgs` SET `name` = 'ScribeAmerica' WHERE `slug` = 'scribeamerica' AND `name` = 'My scribe team';
