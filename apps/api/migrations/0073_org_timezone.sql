-- Each company's time zone (multi-company M2, docs/adr/0068). "Today", reminder hours and every
-- org-wide date follow it instead of the fixed ORG_TIMEZONE. Existing companies (ScribeAmerica)
-- get America/New_York from the default, so nothing changes for them.
ALTER TABLE `orgs` ADD `timezone` text DEFAULT 'America/New_York' NOT NULL;
