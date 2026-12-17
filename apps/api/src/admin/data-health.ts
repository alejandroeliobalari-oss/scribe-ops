/**
 * Data health check (LIV2, docs/adr/0032): records that are missing something Roster needs,
 * each with a link to fix it. Computed on request with a handful of indexed queries; nothing stored.
 */
import { and, asc, eq, gte, isNull, or } from "drizzle-orm";
import { DATA_HEALTH_CHECKS, DATA_HEALTH_LABELS, type DataHealthCheck, type DataHealthItem, type DataHealthReport } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

const blank = (v: string | null | undefined) => !v || !v.trim();
const MAX_ITEMS = 50;

export async function dataHealth(env: Bindings, orgId: string, today: string, now = new Date()): Promise<DataHealthReport> {
  const d = db(env.DB);
  const { providers, scribes, sites, weeklyPatterns } = schema;
  const [provs, people, places, patterns] = await Promise.all([
    d.select({ id: providers.id, name: providers.name, divisionId: providers.divisionId, email: providers.email }).from(providers).where(eq(providers.orgId, orgId)).orderBy(asc(providers.name)),
    d
      .select({ id: scribes.id, name: scribes.name, phone: scribes.phone, personalEmail: scribes.personalEmail, lastDay: scribes.lastDayAvailable })
      .from(scribes)
      .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true)))
      .orderBy(asc(scribes.name)),
    d.select({ id: sites.id, name: sites.name, address: sites.address, lat: sites.latitude, lng: sites.longitude }).from(sites).where(eq(sites.orgId, orgId)).orderBy(asc(sites.name)),
    d
      .select({ id: weeklyPatterns.id, providerId: weeklyPatterns.providerId, siteId: weeklyPatterns.siteId, startTime: weeklyPatterns.startTime, endTime: weeklyPatterns.endTime })
      .from(weeklyPatterns)
      .where(and(eq(weeklyPatterns.orgId, orgId), isNull(weeklyPatterns.scribeId), or(isNull(weeklyPatterns.validUntil), gte(weeklyPatterns.validUntil, today)))),
  ]);
  const providerName = new Map(provs.map((p) => [p.id, p.name]));
  const siteName = new Map(places.map((s) => [s.id, s.name]));
  // Scribes past their Last Day Available are leaving: missing contact info no longer matters.
  const current = people.filter((s) => !s.lastDay || s.lastDay >= today);

  const found: Record<DataHealthCheck, DataHealthItem[]> = {
    provider_no_division: provs.filter((p) => !p.divisionId).map((p) => ({ id: p.id, name: p.name, detail: null, href: `/providers?id=${p.id}` })),
    provider_no_email: provs.filter((p) => blank(p.email)).map((p) => ({ id: p.id, name: p.name, detail: null, href: `/providers?id=${p.id}` })),
    pattern_no_scribe: patterns.map((p) => ({
      id: p.id,
      name: providerName.get(p.providerId) ?? "Provider",
      detail: `${siteName.get(p.siteId) ?? "Site"} · ${p.startTime}–${p.endTime}`,
      href: `/?tab=patterns&provider=${p.providerId}`,
    })),
    scribe_no_phone: current.filter((s) => blank(s.phone)).map((s) => ({ id: s.id, name: s.name, detail: null, href: `/scribes?id=${s.id}` })),
    scribe_no_personal_email: current.filter((s) => blank(s.personalEmail)).map((s) => ({ id: s.id, name: s.name, detail: null, href: `/scribes?id=${s.id}` })),
    site_no_address: places.filter((s) => blank(s.address)).map((s) => ({ id: s.id, name: s.name, detail: null, href: `/sites?id=${s.id}` })),
    site_no_map_pin: places.filter((s) => s.lat == null || s.lng == null).map((s) => ({ id: s.id, name: s.name, detail: null, href: `/sites?id=${s.id}` })),
  };
  const groups = DATA_HEALTH_CHECKS.map((check) => ({
    check,
    ...DATA_HEALTH_LABELS[check],
    count: found[check].length,
    items: found[check].slice(0, MAX_ITEMS),
  }));
  return { checkedAt: now.toISOString(), total: groups.reduce((n, g) => n + g.count, 0), groups };
}
