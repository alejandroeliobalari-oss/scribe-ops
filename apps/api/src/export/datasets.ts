/**
 * Named export datasets (MET1, OFF7). Each builds an ExportTable scoped to what the signed-in
 * manager may see: Chief Scribes get their Divisions' Providers and Shifts only.
 * Free-text notes are left out of every export (docs/adr/0004).
 */
import { and, asc, eq, gte, inArray, lt, lte, ne } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { addDays, zonedParts, type ExportDataset, type ExportParams, type ExportTable } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { shiftViewQuery } from "../shifts/service";
import { dateIn } from "../assistant/util";
import { orgZone } from "../org-zone";

const { shifts, scribes, providers, sites, siteTrainings, providerSites, divisions, timeOffRequests } = schema;

export interface DatasetContext {
  d: DB;
  orgId: string;
  /** Limits a Provider id column to the manager's Divisions; undefined = all. */
  providerScope: (col: typeof shifts.providerId | typeof providers.id) => Promise<SQL | undefined>;
  /** Senior roles see every Division (and time off, which isn't tied to one). */
  senior: boolean;
}

const hours = (a: string, b: string) => Math.round(((Date.parse(b) - Date.parse(a)) / 3_600_000) * 100) / 100;

/** Default range: this month so far, plus 8 weeks ahead for Shifts. */
function range(p: ExportParams, zone: string, aheadDays = 56): { from: string; to: string } {
  const today = dateIn(new Date(), zone);
  return { from: p.from ?? `${today.slice(0, 7)}-01`, to: p.to ?? addDays(today, aheadDays) };
}

function monthBounds(month: string | undefined, zone: string): { month: string; first: string; last: string } {
  const m = month ?? dateIn(new Date(), zone).slice(0, 7);
  const [y, mm] = m.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
  return { month: m, first: `${m}-01`, last };
}

const dayCount = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

export async function buildDataset(ctx: DatasetContext, dataset: ExportDataset, params: ExportParams): Promise<ExportTable | null> {
  const { d, orgId } = ctx;
  const zone = await orgZone(d, orgId);
  switch (dataset) {
    case "shifts": {
      const { from, to } = range(params, zone);
      const rows = await shiftViewQuery(
        d,
        and(
          eq(shifts.orgId, orgId),
          gte(shifts.startsAt, `${addDays(from, -1)}T00:00:00.000Z`),
          lt(shifts.startsAt, `${addDays(to, 2)}T00:00:00.000Z`),
          ne(shifts.status, "cancelled"),
          await ctx.providerScope(shifts.providerId),
        ),
      );
      const out: ExportTable["rows"] = [];
      for (const s of rows) {
        const tz = s.siteTimezone || zone;
        const a = zonedParts(s.startsAt, tz);
        if (a.date < from || a.date > to) continue;
        out.push([a.date, a.time, zonedParts(s.endsAt, tz).time, hours(s.startsAt, s.endsAt), s.siteName, s.providerName, s.scribeName ?? "", s.status === "open" ? "Open" : "Assigned", s.incentiveCents ? s.incentiveCents / 100 : null]);
      }
      return { title: `Shifts ${from} to ${to}`, columns: ["Date", "Start", "End", "Hours", "Site", "Provider", "Scribe", "Status", "Incentive ($)"], rows: out };
    }
    case "hours_by_scribe": {
      const { from, to } = range(params, zone, 0);
      const rows = await shiftViewQuery(
        d,
        and(eq(shifts.orgId, orgId), gte(shifts.startsAt, `${addDays(from, -1)}T00:00:00.000Z`), lt(shifts.startsAt, `${addDays(to, 2)}T00:00:00.000Z`), eq(shifts.status, "assigned"), await ctx.providerScope(shifts.providerId)),
      );
      const by = new Map<string, { name: string; shifts: number; hours: number }>();
      for (const s of rows) {
        const date = zonedParts(s.startsAt, s.siteTimezone || zone).date;
        if (date < from || date > to || !s.scribeId) continue;
        const e = by.get(s.scribeId) ?? { name: s.scribeName ?? "", shifts: 0, hours: 0 };
        e.shifts++;
        e.hours += hours(s.startsAt, s.endsAt);
        by.set(s.scribeId, e);
      }
      const out = [...by.values()].sort((a, b) => b.hours - a.hours).map((e) => [e.name, e.shifts, Math.round(e.hours * 100) / 100]);
      return { title: `Hours by scribe ${from} to ${to}`, columns: ["Scribe", "Shifts", "Hours"], rows: out };
    }
    case "scribes": {
      const rows = await d.select().from(scribes).where(eq(scribes.orgId, orgId)).orderBy(asc(scribes.name));
      const siteRows = await d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId));
      const trained = rows.length ? await d.select().from(siteTrainings).where(inArray(siteTrainings.scribeId, rows.map((r) => r.id))) : [];
      const siteName = new Map(siteRows.map((s) => [s.id, s.name]));
      return {
        title: "Scribes",
        columns: ["Name", "Work email", "Personal email", "Phone", "Start date", "Solo from", "Last day available", "Active", "On probation", "Trained sites"],
        rows: rows.map((s) => [
          s.name, s.workEmail, s.personalEmail, s.phone, s.startDate, s.soloFrom, s.lastDayAvailable, s.active ? "Yes" : "No", s.onProbation ? "Yes" : "No",
          trained.filter((t) => t.scribeId === s.id).map((t) => siteName.get(t.siteId) ?? "").filter(Boolean).sort().join(", "),
        ]),
      };
    }
    case "providers": {
      const rows = await d
        .select({ id: providers.id, name: providers.name, division: divisions.name, email: providers.email, phone: providers.phone, specialty: providers.specialty, language: providers.language, gender: providers.genderPreference })
        .from(providers)
        .leftJoin(divisions, eq(divisions.id, providers.divisionId))
        .where(and(eq(providers.orgId, orgId), await ctx.providerScope(providers.id)))
        .orderBy(asc(providers.name));
      const links = rows.length ? await d.select({ providerId: providerSites.providerId, site: sites.name }).from(providerSites).innerJoin(sites, eq(sites.id, providerSites.siteId)).where(inArray(providerSites.providerId, rows.map((r) => r.id))) : [];
      return {
        title: "Providers",
        columns: ["Name", "Division", "Email", "Phone", "Specialty", "Language", "Scribe gender preference", "Sites"],
        rows: rows.map((p) => [p.name, p.division, p.email, p.phone, p.specialty, p.language, p.gender, links.filter((l) => l.providerId === p.id).map((l) => l.site).sort().join(", ")]),
      };
    }
    case "sites": {
      const rows = await d.select().from(sites).where(eq(sites.orgId, orgId)).orderBy(asc(sites.name));
      return { title: "Sites", columns: ["Name", "Address", "Time zone"], rows: rows.map((s) => [s.name, s.address, s.timezone]) };
    }
    case "time_off": {
      if (!ctx.senior) return null;
      const { month, first, last } = monthBounds(params.month, zone);
      const rows = await d
        .select({ name: scribes.name, email: scribes.workEmail, start: timeOffRequests.startDate, end: timeOffRequests.endDate, notice: timeOffRequests.notice, decidedAt: timeOffRequests.decidedAt })
        .from(timeOffRequests)
        .innerJoin(scribes, eq(scribes.id, timeOffRequests.scribeId))
        .where(and(eq(timeOffRequests.orgId, orgId), eq(timeOffRequests.status, "approved"), lte(timeOffRequests.startDate, last), gte(timeOffRequests.endDate, first)))
        .orderBy(asc(scribes.name), asc(timeOffRequests.startDate));
      return {
        title: `Approved time off ${month}`,
        columns: ["Scribe", "Work email", "First day", "Last day", "Days", `Days in ${month}`, "Notice", "Approved on"],
        rows: rows.map((r) => {
          const a = r.start > first ? r.start : first;
          const b = r.end < last ? r.end : last;
          return [r.name, r.email, r.start, r.end, dayCount(r.start, r.end), dayCount(a, b), r.notice === "advance" ? "Advance" : "Short", r.decidedAt?.slice(0, 10) ?? null];
        }),
      };
    }
  }
}
