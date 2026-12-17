/** Settings > Reports (workstream 8): Monday briefing and monthly leadership report. */
import { eq } from "drizzle-orm";
import type { ReportSettings } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";

export const DEFAULT_REPORT_SETTINGS: ReportSettings = {
  briefingOn: true,
  briefingHour: 7,
  monthlyReportOn: true,
  monthlyRecipients: "account_managers_and_senior_chiefs",
};

export async function getReportSettings(d: DB, orgId: string): Promise<ReportSettings> {
  const row = await d.select().from(schema.reportSettings).where(eq(schema.reportSettings.orgId, orgId)).get();
  if (!row) return DEFAULT_REPORT_SETTINGS;
  return { briefingOn: row.briefingOn, briefingHour: row.briefingHour, monthlyReportOn: row.monthlyReportOn, monthlyRecipients: row.monthlyRecipients };
}

export async function saveReportSettings(d: DB, orgId: string, s: ReportSettings): Promise<void> {
  const values = { ...s, updatedAt: new Date().toISOString() };
  await d.insert(schema.reportSettings).values({ orgId, ...values }).onConflictDoUpdate({ target: schema.reportSettings.orgId, set: values });
}
