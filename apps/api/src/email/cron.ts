/** Cron Triggers for email automation. */
import type { Bindings } from "../env";
import { runShiftReminders } from "./notices";
import { runDaysBeforeRules, runQueuedEmailRules } from "./rules";

/** Hourly trigger: Shift Reminders go out once the site's local reminder hour has passed the day before. */
export const EMAIL_CRON = "0 * * * *";

export async function runEmailCron(env: Bindings): Promise<void> {
  const tally = await runShiftReminders(env);
  if (tally.sent || tally.manual) console.log("shift reminders", tally);
  // Email rules that fire a set number of days before a shift.
  const n = await runDaysBeforeRules(env);
  if (n) console.log("days-before email rules", n);
}

/** Every 5 minutes: email rules with a delay that are now due. */
export async function runEmailRulesEvery5(env: Bindings): Promise<void> {
  const n = await runQueuedEmailRules(env);
  if (n) console.log("delayed email rules", n);
}
