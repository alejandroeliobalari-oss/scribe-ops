/** Cron Triggers for email automation. */
import type { Bindings } from "../env";
import { runProviderOpenNotices, runShiftReminders } from "./notices";

/** Hourly trigger: Shift Reminders go out once the site's local reminder hour has passed the day before. */
export const EMAIL_CRON = "0 * * * *";

export async function runEmailCron(env: Bindings): Promise<void> {
  const tally = await runShiftReminders(env);
  if (tally.sent || tally.manual) console.log("shift reminders", tally);
  // Provider Notices that wait for a date: "N days before" open notices and "still looking".
  const open = await runProviderOpenNotices(env);
  if (open.open || open.stillOpen) console.log("provider open notices", open);
}
