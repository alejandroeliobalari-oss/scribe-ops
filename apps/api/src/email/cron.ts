/** Cron Triggers for email automation. */
import type { Bindings } from "../env";
import { runShiftReminders } from "./notices";

/** Hourly trigger: Shift Reminders go out once the site's local reminder hour has passed the day before. */
export const EMAIL_CRON = "0 * * * *";

export async function runEmailCron(env: Bindings): Promise<void> {
  const tally = await runShiftReminders(env);
  if (tally.sent || tally.manual) console.log("shift reminders", tally);
}
