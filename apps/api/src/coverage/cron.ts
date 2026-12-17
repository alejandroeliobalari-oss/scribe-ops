/** Coverage jobs, on the existing 5-minute trigger (no new cron in wrangler.jsonc). */
import type { Bindings } from "../env";
import { runEscalation } from "./alerts";
import { runDigest } from "./digest";
import { runCallOutPrompts } from "./call-out";

export const COVERAGE_CRON = "*/5 * * * *";

export async function runCoverageCron(env: Bindings, at: Date): Promise<void> {
  const prompted = await runCallOutPrompts(env, at.getTime());
  if (prompted) console.log("call-out prompts", prompted);
  const ladder = await runEscalation(env, at.getTime());
  if (ladder.reannounced || ladder.alerted) console.log("coverage escalation", ladder);
  // The digest checks the hour itself; run it in the first 5 minutes of each hour only.
  if (at.getUTCMinutes() < 5) {
    const digest = await runDigest(env, at);
    if (digest.sent) console.log("open shift digest", digest);
  }
}
