/**
 * Segments: groups of Scribes to message or send a Notice to (COM5, POR8).
 * - all: every active Scribe
 * - site: Scribes trained at any of the Sites
 * - division: Scribes with Shifts for the Division's Providers in the last 30 or next 60 days
 * - departing: Scribes whose Last Day Available falls in the month
 * A Chief Scribe may only pick their own Divisions (docs/adr/0011).
 */
import { published } from "../shifts/published";
import { and, eq, gte, inArray, like, lt } from "drizzle-orm";
import { describeSegment, type Segment } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings, SessionUser } from "../env";

export interface SegmentScribe {
  id: string;
  name: string;
  personalEmail: string | null;
  workEmail: string;
  userId: string | null;
}

export function segmentAllowed(user: Pick<SessionUser, "divisionIds">, s: Segment): boolean {
  if (user.divisionIds === null) return true;
  return s.kind === "division" && s.divisionIds.every((d) => user.divisionIds!.includes(d));
}

export async function resolveSegment(env: Bindings, orgId: string, s: Segment, now = new Date()): Promise<SegmentScribe[]> {
  const d = db(env.DB);
  const sc = schema.scribes;
  const cols = { id: sc.id, name: sc.name, personalEmail: sc.personalEmail, workEmail: sc.workEmail, userId: sc.userId };
  const active = and(eq(sc.orgId, orgId), eq(sc.active, true));
  switch (s.kind) {
    case "all":
      return d.select(cols).from(sc).where(active).orderBy(sc.name);
    case "departing":
      return d.select(cols).from(sc).where(and(active, like(sc.lastDayAvailable, `${s.month}-%`))).orderBy(sc.name);
    case "site":
      return d
        .selectDistinct(cols)
        .from(sc)
        .innerJoin(schema.siteTrainings, eq(schema.siteTrainings.scribeId, sc.id))
        .where(and(active, inArray(schema.siteTrainings.siteId, s.siteIds)))
        .orderBy(sc.name);
    case "division":
      return d
        .selectDistinct(cols)
        .from(sc)
        .innerJoin(schema.shifts, eq(schema.shifts.scribeId, sc.id))
        .innerJoin(schema.providers, eq(schema.providers.id, schema.shifts.providerId))
        .where(
          and(
            active,
            inArray(schema.providers.divisionId, s.divisionIds),
            published(),
            gte(schema.shifts.startsAt, new Date(now.getTime() - 30 * 86_400_000).toISOString()),
            lt(schema.shifts.startsAt, new Date(now.getTime() + 60 * 86_400_000).toISOString()),
          ),
        )
        .orderBy(sc.name);
  }
}

/** The Segment in words, with Site and Division names filled in. */
export async function segmentLabel(env: Bindings, orgId: string, s: Segment): Promise<string> {
  const d = db(env.DB);
  const names: Record<string, string> = {};
  if (s.kind === "site") {
    for (const r of await d.select({ id: schema.sites.id, name: schema.sites.name }).from(schema.sites).where(and(eq(schema.sites.orgId, orgId), inArray(schema.sites.id, s.siteIds)))) names[r.id] = r.name;
  }
  if (s.kind === "division") {
    for (const r of await d
      .select({ id: schema.divisions.id, name: schema.divisions.name })
      .from(schema.divisions)
      .where(and(eq(schema.divisions.orgId, orgId), inArray(schema.divisions.id, s.divisionIds))))
      names[r.id] = r.name;
  }
  return describeSegment(s, names);
}
