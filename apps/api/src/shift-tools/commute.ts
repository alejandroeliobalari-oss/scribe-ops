/**
 * Commute-aware suggestions (PRO7, docs/adr/0026). A Scribe may give a home ZIP code (only the
 * ZIP, never an address). Its centre is looked up once from a free public ZIP service and kept in
 * zip_locations; distance to a Site uses the Site's map pin (sites.latitude/longitude). Smart
 * Assign uses it for same-day gaps (commutePoints in @scribe-ops/shared).
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { milesBetween } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

const z = schema.zipLocations;
/** Free, keyless ZIP lookup (only the 5-digit ZIP is sent). */
export const ZIP_LOOKUP_URL = "https://api.zippopotam.us/us/";

/** Looks a ZIP up once; later calls read the stored answer. Never throws. */
export async function locateZip(env: Bindings, zip: string, fetcher: typeof fetch = fetch): Promise<{ lat: number; lng: number } | null> {
  const d = db(env.DB);
  const known = await d.select().from(z).where(eq(z.zip, zip)).get();
  if (known) return known.found && known.latitude != null && known.longitude != null ? { lat: known.latitude, lng: known.longitude } : null;
  try {
    const res = await fetcher(`${ZIP_LOOKUP_URL}${encodeURIComponent(zip)}`, { headers: { Accept: "application/json" } });
    if (res.status === 404) {
      await d.insert(z).values({ zip, found: false }).onConflictDoNothing();
      return null;
    }
    if (!res.ok) return null; // try again next time
    const json = (await res.json()) as { places?: { latitude?: string; longitude?: string }[] };
    const p = json.places?.[0];
    const lat = Number(p?.latitude);
    const lng = Number(p?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      await d.insert(z).values({ zip, found: false }).onConflictDoNothing();
      return null;
    }
    await d.insert(z).values({ zip, latitude: lat, longitude: lng, found: true }).onConflictDoNothing();
    return { lat, lng };
  } catch (err) {
    console.error("zip lookup failed", err);
    return null;
  }
}

/** Miles from each Scribe's home ZIP centre to each Site, for Smart Assign. Only stored ZIPs; no lookups here. */
export async function commuteMiles(env: Bindings, orgId: string, siteIds: string[]): Promise<(scribeId: string, siteId: string) => number | null> {
  const d = db(env.DB);
  if (!siteIds.length) return () => null;
  const [sites, people] = await Promise.all([
    d
      .select({ id: schema.sites.id, lat: schema.sites.latitude, lng: schema.sites.longitude })
      .from(schema.sites)
      .where(and(eq(schema.sites.orgId, orgId), inArray(schema.sites.id, siteIds))),
    d
      .select({ id: schema.scribes.id, lat: z.latitude, lng: z.longitude })
      .from(schema.scribes)
      .innerJoin(z, eq(z.zip, schema.scribes.homeZip))
      .where(and(eq(schema.scribes.orgId, orgId), isNotNull(schema.scribes.homeZip), eq(z.found, true))),
  ]);
  const site = new Map(sites.filter((s) => s.lat != null && s.lng != null).map((s) => [s.id, { lat: s.lat!, lng: s.lng! }]));
  const home = new Map(people.filter((p) => p.lat != null && p.lng != null).map((p) => [p.id, { lat: p.lat!, lng: p.lng! }]));
  return (scribeId, siteId) => {
    const a = home.get(scribeId);
    const b = site.get(siteId);
    return a && b ? milesBetween(a, b) : null;
  };
}
