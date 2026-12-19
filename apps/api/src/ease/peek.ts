/**
 * Peek cards (EVE2, docs/adr/0043): a few facts about a scribe, provider or site, for the small
 * card shown on hover or tap. The same walls as the full pages: a Chief Scribe sees only their
 * Divisions' scribes and providers, a Senior Chief only their Clients (docs/adr/0035). Anything
 * out of scope answers null (the route turns it into 404).
 */
import { and, asc, eq, gte, inArray, ne } from "drizzle-orm";
import type { PeekKind, PeekView } from "@scribe-ops/shared";
import { shiftLabel } from "../assistant/util";
import type { DB } from "../db/client";
import { schema } from "../db/client";
import type { SessionUser } from "../env";
import { siteVisible, visibleScribeIds } from "../clients/wall";
import type { ProviderScope } from "../auth/scope";

const { shifts, providers, sites, scribes, divisions, scribeDivisions, providerSites } = schema;

async function nextShift(d: DB, orgId: string, where: ReturnType<typeof eq>, providerOk: (id: string) => boolean, now: Date) {
  const rows = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, providerId: shifts.providerId, providerName: providers.name, siteName: sites.name, timezone: sites.timezone })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.orgId, orgId), where, ne(shifts.status, "cancelled"), eq(shifts.draft, false), gte(shifts.startsAt, now.toISOString())))
    .orderBy(asc(shifts.startsAt))
    .limit(5);
  const s = rows.find((r) => providerOk(r.providerId));
  if (!s || Date.parse(s.startsAt) - now.getTime() > 60 * 86_400_000) return null;
  return { id: s.id, label: shiftLabel(s) };
}

export async function loadPeek(d: DB, u: SessionUser, scope: ProviderScope, kind: PeekKind, id: string, now = new Date()): Promise<PeekView | null> {
  const providerOk = (pid: string) => scope === "all" || scope.includes(pid);
  if (kind === "scribe") {
    const visible = await visibleScribeIds(d, u);
    if (visible !== "all" && !visible.has(id)) return null;
    const s = await d.select().from(scribes).where(and(eq(scribes.id, id), eq(scribes.orgId, u.orgId))).get();
    if (!s) return null;
    const homes = await d.select({ name: divisions.name }).from(scribeDivisions).innerJoin(divisions, eq(divisions.id, scribeDivisions.divisionId)).where(eq(scribeDivisions.scribeId, id));
    const today = now.toISOString().slice(0, 10);
    const facts = [
      !s.active && "Inactive",
      s.soloFrom && s.soloFrom > today && "In training",
      s.onProbation && "On probation",
      s.isFloat && "Float scribe",
      s.lastDayAvailable && s.lastDayAvailable >= today && `Last day ${s.lastDayAvailable}`,
      s.languages.length > 0 && `Speaks ${s.languages.join(", ")}`,
    ].filter((f): f is string => typeof f === "string");
    return {
      kind,
      id,
      name: s.name,
      phone: s.phone,
      division: homes.map((h) => h.name).join(", ") || null,
      nextShift: await nextShift(d, u.orgId, eq(shifts.scribeId, id), providerOk, now),
      facts,
      href: `/scribes/${id}`,
    };
  }
  if (kind === "provider") {
    if (!providerOk(id)) return null;
    const p = await d
      .select({ name: providers.name, phone: providers.phone, specialty: providers.specialty, language: providers.language, division: divisions.name, endDate: providers.endDate })
      .from(providers)
      .leftJoin(divisions, eq(divisions.id, providers.divisionId))
      .where(and(eq(providers.id, id), eq(providers.orgId, u.orgId)))
      .get();
    if (!p) return null;
    const facts = [p.specialty, p.language && `Needs ${p.language}`, p.endDate && `Last clinic day ${p.endDate}`].filter((f): f is string => !!f);
    return { kind, id, name: p.name, phone: p.phone, division: p.division, nextShift: await nextShift(d, u.orgId, eq(shifts.providerId, id), providerOk, now), facts, href: `/providers?id=${id}` };
  }
  // Site
  if (!(await siteVisible(d, u, id))) return null;
  const s = await d.select().from(sites).where(and(eq(sites.id, id), eq(sites.orgId, u.orgId))).get();
  if (!s) return null;
  const provs = await d.select({ providerId: providerSites.providerId }).from(providerSites).where(eq(providerSites.siteId, id));
  const provIds = provs.map((p) => p.providerId).filter(providerOk);
  const divs = provIds.length
    ? await d.selectDistinct({ name: divisions.name }).from(providers).innerJoin(divisions, eq(divisions.id, providers.divisionId)).where(inArray(providers.id, provIds))
    : [];
  const facts = [s.address && `Address: ${s.address}`, s.parking && `Parking: ${s.parking}`, s.ehr && `EHR: ${s.ehr}`].filter((f): f is string => !!f);
  return {
    kind,
    id,
    name: s.name,
    phone: s.clinicContact,
    division: divs.map((x) => x.name).sort().join(", ") || null,
    nextShift: await nextShift(d, u.orgId, eq(shifts.siteId, id), providerOk, now),
    facts,
    href: `/sites?id=${id}`,
  };
}
