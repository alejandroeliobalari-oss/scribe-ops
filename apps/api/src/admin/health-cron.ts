/**
 * Hourly admin and reliability jobs (round two, workstream 8, docs/adr/0032), run by the existing
 * hourly Cron Trigger (no new cron: the free plan allows 5 per account). Each part is cheap and
 * mostly returns early: the limits watch makes one Cloudflare request when connected; the access
 * review reminder only queries on day 1 and day 30 of a quarter.
 */
import type { Bindings } from "../env";
import { runLimitsWatch } from "../ops/usage";
import { remindAccessReview } from "./access-review";

export async function runAdminHealthHourly(env: Bindings, now = new Date()): Promise<void> {
  await runLimitsWatch(env, now);
  await remindAccessReview(env, now);
}
