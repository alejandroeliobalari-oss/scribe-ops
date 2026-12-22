/**
 * Each company's time zone (multi-company M2, docs/adr/0068). Everything that asks "what day is
 * it", "what hour is it" or "when does this day start" for a company passes the zone from here;
 * nothing falls back to a fixed Eastern zone any more.
 *
 * Read once and kept briefly: a request (or a job looping companies) may ask many times, and the
 * value rarely changes. The cache is per database binding, so tests with fresh databases never
 * share it. A change made in this isolate shows at once (setOrgZone forgets the old value);
 * other isolates pick it up within ZONE_TTL_MS.
 */
import { eq } from "drizzle-orm";
import { DEFAULT_TIMEZONE, isTimeZone, localDate } from "@scribe-ops/shared";
import type { Context } from "hono";
import { db, schema, type DB } from "./db/client";
import type { AppEnv, Bindings } from "./env";
import { orgsForRun } from "./ops/org-batch";

const ZONE_TTL_MS = 30_000;
const caches = new WeakMap<object, Map<string, { tz: string; at: number }>>();

function cacheOf(d: DB): Map<string, { tz: string; at: number }> {
  const key = (d as unknown as { $client?: object }).$client ?? d;
  let m = caches.get(key);
  if (!m) caches.set(key, (m = new Map()));
  return m;
}

/** The company's IANA time zone, e.g. "America/Los_Angeles". */
export async function orgZone(d: DB, orgId: string, now = Date.now()): Promise<string> {
  const cache = cacheOf(d);
  const hit = cache.get(orgId);
  if (hit && now - hit.at < ZONE_TTL_MS) return hit.tz;
  const row = await d.select({ tz: schema.orgs.timezone }).from(schema.orgs).where(eq(schema.orgs.id, orgId)).get();
  // A zone this runtime can't read (hand-edited row) would throw in every date helper: use the default.
  const tz = row?.tz && isTimeZone(row.tz) ? row.tz : DEFAULT_TIMEZONE;
  cache.set(orgId, { tz, at: now });
  return tz;
}

/** Every active company with its zone, for jobs that loop companies (suspended and closed ones are skipped, docs/adr/0071). */
export async function orgsWithZones(d: DB): Promise<{ id: string; tz: string }[]> {
  const rows = await d.select({ id: schema.orgs.id, tz: schema.orgs.timezone }).from(schema.orgs).where(eq(schema.orgs.status, "active")).all();
  const cache = cacheOf(d);
  const now = Date.now();
  return rows.map((r) => {
    const tz = isTimeZone(r.tz) ? r.tz : DEFAULT_TIMEZONE;
    cache.set(r.id, { tz, at: now });
    return { id: r.id, tz };
  });
}

/** Saves the company's zone (already validated) and forgets the cached one. */
export async function setOrgZone(d: DB, orgId: string, tz: string): Promise<void> {
  await d.update(schema.orgs).set({ timezone: tz }).where(eq(schema.orgs.id, orgId));
  cacheOf(d).delete(orgId);
}

/** Today's date (YYYY-MM-DD) for the company. */
export async function orgTodayOf(d: DB, orgId: string, now: Date = new Date()): Promise<string> {
  return localDate(now, await orgZone(d, orgId));
}

/** The signed-in person's company zone, for a route. */
export const zoneOf = (c: Context<AppEnv>) => orgZone(db(c.env.DB), c.var.user.orgId);

/** The signed-in person's company's date today (YYYY-MM-DD), for a route. */
export async function todayOf(c: Context<AppEnv>, now: Date = new Date()): Promise<string> {
  return localDate(now, await zoneOf(c));
}

/**
 * The companies a job loop works on this run (orgsForRun, multi-company M3, docs/adr/0069), each
 * with its own zone, so the loop works out the company's hour and day inside it.
 */
export async function orgZonesForRun(env: Bindings, loop: string): Promise<{ id: string; tz: string }[]> {
  const ids = await orgsForRun(env, loop);
  if (ids.length === 0) return [];
  const d = db(env.DB);
  const zones = new Map((await orgsWithZones(d)).map((o) => [o.id, o.tz]));
  return ids.map((id) => ({ id, tz: zones.get(id) ?? DEFAULT_TIMEZONE }));
}
