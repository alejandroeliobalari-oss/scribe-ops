-- Words (readiness WS6, docs/adr/0066). A company's own words for its workers, places and
-- providers, and the starter kit it last applied. Additive: an org with no rows keeps Roster's
-- words (ScribeAmerica's), so nothing changes until someone edits Settings > Words.
CREATE TABLE `org_words` (
	`org_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`org_id`, `key`),
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE no action
);
