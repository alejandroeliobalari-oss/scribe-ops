/** Loads the people, Shift and Site behind an email and turns them into placeholder values. */
import { and, asc, eq } from "drizzle-orm";
import { formatShiftDate, formatShiftTimeRange, type PlaceholderValues } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

export async function loadShiftContext(env: Bindings, orgId: string, shiftId: string) {
  const d = db(env.DB);
  const s = schema;
  // Separate queries: D1 joins that select whole tables clobber same-named columns (id, org_id, name).
  const shift = await d.select().from(s.shifts).where(and(eq(s.shifts.id, shiftId), eq(s.shifts.orgId, orgId))).get();
  if (!shift) return null;
  const [provider, site, scribe] = await Promise.all([
    d.select().from(s.providers).where(and(eq(s.providers.id, shift.providerId), eq(s.providers.orgId, orgId))).get(),
    d.select().from(s.sites).where(and(eq(s.sites.id, shift.siteId), eq(s.sites.orgId, orgId))).get(),
    shift.scribeId ? d.select().from(s.scribes).where(and(eq(s.scribes.id, shift.scribeId), eq(s.scribes.orgId, orgId))).get() : undefined,
  ]);
  if (!provider || !site) return null;
  return { shift, provider, site, scribe: scribe ?? null };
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
    "shift.time": formatShiftTimeRange(ctx.shift.startsAt, ctx.shift.endsAt, tz),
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
    .where(and(eq(schema.users.orgId, orgId), eq(schema.users.role, "senior_chief")))
    .orderBy(asc(schema.users.createdAt))
    .get();
  return admin?.name ?? "";
}
