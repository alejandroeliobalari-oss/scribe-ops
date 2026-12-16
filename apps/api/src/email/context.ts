/** Loads the people, Shift and Site behind an email and turns them into placeholder values. */
import { and, asc, eq } from "drizzle-orm";
import { formatShiftDate, formatShiftTime, type PlaceholderValues } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

export async function loadShiftContext(env: Bindings, orgId: string, shiftId: string) {
  const d = db(env.DB);
  const s = schema;
  const row = await d
    .select({ shift: s.shifts, provider: s.providers, site: s.sites })
    .from(s.shifts)
    .innerJoin(s.providers, eq(s.shifts.providerId, s.providers.id))
    .innerJoin(s.sites, eq(s.shifts.siteId, s.sites.id))
    .where(and(eq(s.shifts.id, shiftId), eq(s.shifts.orgId, orgId)))
    .get();
  if (!row) return null;
  const scribe = row.shift.scribeId
    ? await d.select().from(s.scribes).where(and(eq(s.scribes.id, row.shift.scribeId), eq(s.scribes.orgId, orgId))).get()
    : undefined;
  return { ...row, scribe: scribe ?? null };
}
export type ShiftContext = NonNullable<Awaited<ReturnType<typeof loadShiftContext>>>;

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export function scribeValues(scribe: { name: string; lastDayAvailable?: string | null }): PlaceholderValues {
  return {
    "scribe.name": scribe.name,
    "scribe.first_name": firstName(scribe.name),
    ...(scribe.lastDayAvailable ? { "scribe.lda": formatShiftDate(`${scribe.lastDayAvailable}T12:00:00Z`, "UTC") } : {}),
  };
}

export function shiftValues(ctx: ShiftContext): PlaceholderValues {
  const tz = ctx.site.timezone;
  return {
    "provider.name": ctx.provider.name,
    "site.name": ctx.site.name,
    "shift.date": formatShiftDate(ctx.shift.startsAt, tz),
    "shift.time": formatShiftTime(ctx.shift.startsAt, ctx.shift.endsAt, tz),
    ...(ctx.scribe ? scribeValues(ctx.scribe) : {}),
  };
}

/** Name used to sign automatic emails: whoever connected Google, else the first Admin. */
export async function adminName(env: Bindings, orgId: string): Promise<string> {
  const d = db(env.DB);
  const conn = await d
    .select({ name: schema.users.name })
    .from(schema.googleConnections)
    .innerJoin(schema.users, eq(schema.googleConnections.connectedBy, schema.users.id))
    .where(eq(schema.googleConnections.orgId, orgId))
    .get();
  if (conn) return conn.name;
  const admin = await d
    .select({ name: schema.users.name })
    .from(schema.users)
    .where(and(eq(schema.users.orgId, orgId), eq(schema.users.role, "admin")))
    .orderBy(asc(schema.users.createdAt))
    .get();
  return admin?.name ?? "";
}
