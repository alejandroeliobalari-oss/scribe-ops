-- One email, one company (docs/adr/0067, Ale's choice 2026-12-22). Undoes the per-company email
-- indexes of 0072: a manager, Scribe, Client or Provider login email belongs to one company only.
--
-- Check first: the statement below fails, and with it the whole migration, if any email is already
-- in two companies (users, scribes, or a user in one company and a Scribe in another). Live has one
-- company today, so nothing should be found; if something is, sort those people out by hand first.
CREATE TABLE `_one_email_check` (`dupes` integer NOT NULL CHECK (`dupes` = 0));--> statement-breakpoint
INSERT INTO `_one_email_check` (`dupes`) SELECT
  (SELECT count(*) FROM (SELECT `email` FROM `users` GROUP BY `email` HAVING count(DISTINCT `org_id`) > 1))
  + (SELECT count(*) FROM (SELECT `work_email` FROM `scribes` GROUP BY `work_email` HAVING count(DISTINCT `org_id`) > 1))
  + (SELECT count(*) FROM `users` u JOIN `scribes` s ON lower(s.`work_email`) = lower(u.`email`) AND s.`org_id` <> u.`org_id`);--> statement-breakpoint
DROP TABLE `_one_email_check`;--> statement-breakpoint
DROP INDEX IF EXISTS `users_org_email_uq`;--> statement-breakpoint
DROP INDEX IF EXISTS `users_email_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_uq` ON `users` (`email`);--> statement-breakpoint
DROP INDEX IF EXISTS `scribes_org_work_email_uq`;--> statement-breakpoint
DROP INDEX IF EXISTS `scribes_work_email_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `scribes_work_email_uq` ON `scribes` (`work_email`);
