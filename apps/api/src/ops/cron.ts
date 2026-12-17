/** Nightly ops jobs, run with the daily 07:00 UTC Cron Trigger (docs/adr/0016). */
import type { Bindings } from "../env";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { runBackup } from "./backup";
import { guarded } from "./errors";
import { runRetention } from "./retention";

export async function runNightlyOps(env: Bindings, now = new Date()): Promise<void> {
  // Back up first, so retention never deletes something the last backup didn't hold.
  // Backups stay off until an org turns on the "Nightly backups" Feature Flag (Ale: no cost until Roster is paid for).
  if (await backupsWanted(env)) await guarded(env, "cron backup", () => runBackup(env, "nightly", now));
  await guarded(env, "cron retention", async () => {
    const tally = await runRetention(env, now);
    console.log("retention", JSON.stringify(tally));
  });
}

/** A backup holds every org, so it runs when any org has turned the flag on (org-wide choice). */
async function backupsWanted(env: Bindings): Promise<boolean> {
  const row = await db(env.DB)
    .select({ enabled: schema.featureFlags.enabled })
    .from(schema.featureFlags)
    .where(eq(schema.featureFlags.flag, "nightly_backups"))
    .all();
  return row.some((r) => r.enabled);
}
