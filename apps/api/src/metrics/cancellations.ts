/**
 * Provider cancellations report: Shifts cancelled because the Provider cancelled their clinic,
 * with how much notice they gave (packages/shared/src/cancellations.ts).
 */
import { and, asc, eq, gte, lt, type SQL } from "drizzle-orm";
import { addDays, localDate, noticeOf, summarizeProviderCancellations, type ProviderCancellationRow, type ProviderCancellationsReport } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";

const t = schema.shifts;

export async function loadProviderCancellations(d: DB, orgId: string, range: { from: string; to: string }, scope: SQL | undefined): Promise<ProviderCancellationsReport> {
  const rows = await d
    .select({
      shiftId: t.id,
      startsAt: t.startsAt,
      endsAt: t.endsAt,
      siteTimezone: schema.sites.timezone,
      providerId: t.providerId,
      providerName: schema.providers.name,
      siteName: schema.sites.name,
      scribeName: schema.scribes.name,
      noticeAt: t.cancelNoticeAt,
    })
    .from(t)
    .innerJoin(schema.providers, eq(schema.providers.id, t.providerId))
    .innerJoin(schema.sites, eq(schema.sites.id, t.siteId))
    .leftJoin(schema.scribes, eq(schema.scribes.id, t.scribeId))
    .where(
      and(
        eq(t.orgId, orgId),
        eq(t.status, "cancelled"),
        eq(t.cancelReason, "provider_cancelled"),
        // Padded a day each side; filtered by the Site-local date below.
        gte(t.startsAt, `${addDays(range.from, -1)}T00:00:00.000Z`),
        lt(t.startsAt, `${addDays(range.to, 2)}T00:00:00.000Z`),
        scope,
      ),
    )
    .orderBy(asc(t.startsAt));
  const out: ProviderCancellationRow[] = rows
    .filter((r) => {
      const day = localDate(r.startsAt, r.siteTimezone);
      return day >= range.from && day <= range.to;
    })
    .map((r) => ({
      ...r,
      notice: r.noticeAt ? noticeOf(r.startsAt, r.noticeAt, r.siteTimezone) : null,
      hours: Math.round(((Date.parse(r.endsAt) - Date.parse(r.startsAt)) / 3_600_000) * 10) / 10,
    }));
  return { from: range.from, to: range.to, rows: out, ...summarizeProviderCancellations(out) };
}
