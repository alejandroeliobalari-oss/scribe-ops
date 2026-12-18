/** Settings > Email: automatic email switches and Booking Link availability. */
import { eq } from "drizzle-orm";
import type { EmailSettingsInput } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

export const DEFAULT_EMAIL_SETTINGS: EmailSettingsInput = {
  providerNoticesOn: true,
  shiftRemindersOn: true,
  pickupEmailsOn: true,
  reminderHour: 17,
  providerOpenNoticesOn: true,
  openNoticeTiming: "right_away",
  openNoticeDays: 14,
  stillOpenReminderOn: false,
  stillOpenReminderDays: 7,
  coverageFoundOn: true,
  assignEmailsOn: true,
  releasedEmailsOn: true,
  scribeEmailDays: 90,
  providerTeamCopiesOn: true,
  bookingWeekdays: [1, 2, 3, 4, 5],
  bookingStartTime: "09:00",
  bookingEndTime: "17:00",
  bookingTimezone: "America/New_York",
  meetingMinutes: 30,
  bookingHorizonDays: 14,
  bookingMinNoticeHours: 12,
};

export async function getEmailSettings(env: Bindings, orgId: string): Promise<EmailSettingsInput> {
  const row = await db(env.DB).select().from(schema.emailSettings).where(eq(schema.emailSettings.orgId, orgId)).get();
  if (!row) return DEFAULT_EMAIL_SETTINGS;
  const { orgId: _o, updatedAt: _u, ...settings } = row;
  return settings;
}

export async function saveEmailSettings(env: Bindings, orgId: string, input: EmailSettingsInput): Promise<void> {
  const set = { ...input, updatedAt: new Date().toISOString() };
  await db(env.DB)
    .insert(schema.emailSettings)
    .values({ orgId, ...set })
    .onConflictDoUpdate({ target: schema.emailSettings.orgId, set });
}
