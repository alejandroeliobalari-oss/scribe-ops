/**
 * Owned by workstream: AI assistant. "Leaving soon": Scribes whose LDA falls in the next
 * 30/60/90 days, their weekly hours and the Providers and Sites their departure affects.
 * Shape mirrors `Departures` in packages/shared/src/metrics.ts (owned by the metrics
 * workstream); switch to importing it once both PRs are merged.
 */
import { and, eq, gte, inArray, isNotNull, lt, lte } from "drizzle-orm";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { addDays, dateIn, daysBetween } from "./util";

export interface DepartingScribe {
  scribeId: string;
  name: string;
  lastDayAvailable: string;
  daysLeft: number;
  ldaConfirmedAt: string | null;
  /** Average weekly hours of assigned Shifts over the next 4 weeks. */
  weeklyHours: number;
  providers: { id: string; name: string }[];
  sites: { id: string; name: string }[];
}
export interface Departures {
  asOf: string;
  scribes: DepartingScribe[];
  within: Record<"d30" | "d60" | "d90", { scribes: number; weeklyHours: number }>;
}

export interface ShiftForDepartures {
  scribeId: string;
  startsAt: string;
  endsAt: string;
  providerId: string;
  providerName: string;
  siteId: string;
  siteName: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Pure aggregation, so it can be tested without a database. */
export function buildDepartures(
  asOf: string,
  scribes: { id: string; name: string; lastDayAvailable: string; ldaConfirmedAt: string | null }[],
  shifts: ShiftForDepartures[],
): Departures {
  const out: DepartingScribe[] = scribes
    .map((s) => {
      const mine = shifts.filter((sh) => sh.scribeId === s.id);
      const hours = mine.reduce((h, sh) => {
        const len = (Date.parse(sh.endsAt) - Date.parse(sh.startsAt)) / 3_600_000;
        return Number.isFinite(len) && len > 0 ? h + len : h;
      }, 0);
      const providers = new Map(mine.map((sh) => [sh.providerId, sh.providerName]));
      const sites = new Map(mine.map((sh) => [sh.siteId, sh.siteName]));
      return {
        scribeId: s.id,
        name: s.name,
        lastDayAvailable: s.lastDayAvailable,
        daysLeft: daysBetween(asOf, s.lastDayAvailable),
        ldaConfirmedAt: s.ldaConfirmedAt,
        weeklyHours: round1(hours / 4),
        providers: [...providers].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
        sites: [...sites].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);
  const bucket = (days: number) => {
    const list = out.filter((s) => s.daysLeft <= days);
    return { scribes: list.length, weeklyHours: round1(list.reduce((h, s) => h + s.weeklyHours, 0)) };
  };
  return { asOf, scribes: out, within: { d30: bucket(30), d60: bucket(60), d90: bucket(90) } };
}

export async function getDepartures(env: Bindings, orgId: string, days: number, now = new Date()): Promise<Departures> {
  const d = db(env.DB);
  const asOf = dateIn(now);
  const sc = schema.scribes;
  const scribes = await d
    .select({ id: sc.id, name: sc.name, lastDayAvailable: sc.lastDayAvailable, ldaConfirmedAt: sc.ldaConfirmedAt })
    .from(sc)
    .where(
      and(
        eq(sc.orgId, orgId),
        eq(sc.active, true),
        isNotNull(sc.lastDayAvailable),
        gte(sc.lastDayAvailable, asOf),
        lte(sc.lastDayAvailable, addDays(asOf, days)),
      ),
    );
  const leaving = scribes.filter((s): s is typeof s & { lastDayAvailable: string } => !!s.lastDayAvailable);
  if (!leaving.length) return buildDepartures(asOf, [], []);

  const sh = schema.shifts;
  const shifts = await d
    .select({
      scribeId: sh.scribeId,
      startsAt: sh.startsAt,
      endsAt: sh.endsAt,
      providerId: sh.providerId,
      providerName: schema.providers.name,
      siteId: sh.siteId,
      siteName: schema.sites.name,
    })
    .from(sh)
    .innerJoin(schema.providers, eq(schema.providers.id, sh.providerId))
    .innerJoin(schema.sites, eq(schema.sites.id, sh.siteId))
    .where(
      and(
        eq(sh.orgId, orgId),
        eq(sh.status, "assigned"),
        inArray(sh.scribeId, leaving.map((s) => s.id)),
        gte(sh.startsAt, now.toISOString()),
        lt(sh.startsAt, new Date(now.getTime() + 28 * 86_400_000).toISOString()),
      ),
    );
  return buildDepartures(
    asOf,
    leaving,
    shifts.filter((s): s is ShiftForDepartures => !!s.scribeId),
  );
}
