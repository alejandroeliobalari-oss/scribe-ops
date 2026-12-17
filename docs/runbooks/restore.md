# Restore Roster's database

Pick the first option that fits. Commands run from `apps/api` on a machine signed in with `npx wrangler login`. The production database is `roster` (`--env production`).

## 1. Undo a bad change from the last 7 days (D1 Time Travel, free)

1. Find a moment just before the problem: `npx wrangler d1 time-travel info roster --env production --timestamp 2026-12-17T14:00:00Z`. It prints a bookmark.
2. Restore to it: `npx wrangler d1 time-travel restore roster --env production --bookmark <bookmark>`. Everything after that moment is undone, so note what people entered since.
3. Sign in and check the Calendar and Activity page.

## 2. Restore a nightly backup (only when the "Nightly backups" feature is on and R2 is set up)

1. In Cloudflare, R2 > the backup bucket > `backups/` (or `_backups/` in the documents bucket), download the file for the night you want and `gunzip` it.
2. Make a fresh database: `npx wrangler d1 create roster-restore`, add it to `wrangler.jsonc` temporarily, then `npx wrangler d1 migrations apply roster-restore --remote`.
3. Load the backup: `npx wrangler d1 execute roster-restore --remote --file backup.sql`. The file deletes then reinserts every table, parents first.
4. Check it (`npx wrangler d1 execute roster-restore --remote --command "SELECT count(*) FROM shifts"`), then point the production `database_id` at it and deploy, or copy the rows you need back.

## 3. Restore from a downloaded copy (Settings > Security > Download)

The download holds one team's rows as INSERT statements, without sign-in sessions or Google keys. Load it into a fresh, migrated database as in step 2.3. Everyone signs in again and Google has to be reconnected in Settings.

After any restore, write down what happened in the Activity Log export or a short note, and check that backups and alerts still run (Settings > Security).
