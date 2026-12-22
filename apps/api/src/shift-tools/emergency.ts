/**
 * Same-day Site Emergency (COM1, docs/adr/0026). A manager closes a Site for today in one step:
 * a Site Closure for today cancels the Shifts still to come (deleting the Closure on the calendar
 * restores them), every Scribe and Provider with a Shift there today is told, and the manager sees
 * who has read it. Scribes confirm with "Mark as read" in the portal; Providers on a link in the email.
 */
import { inActiveCompany } from "../company/active";
import { and, desc, eq, gte, inArray, isNull, lt, ne } from "drizzle-orm";
import { addDays, localDate, type PortalEmergency, type SiteEmergencyInput, type SiteEmergencyView } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { deliver } from "../email/outbox";
import { adminName } from "../email/context";
import { companyAppUrl } from "../company/identity";
import { createClosure } from "../shifts/closures";
import { newToken, sha256Hex } from "../auth/session";
import type { ProviderScope } from "../auth/scope";

const em = schema.siteEmergencies;
const rc = schema.siteEmergencyRecipients;

export type EmergencyResult = { ok: true; id: string; cancelled: number; scribes: number; providers: number } | { ok: false; error: "not_found" | "nobody_in_scope" };

/** Shifts at the Site on its local date (started or not), not cancelled, published, in scope. */
async function todaysShifts(env: Bindings, orgId: string, siteId: string, tz: string, date: string, scope: ProviderScope) {
  const rows = await db(env.DB)
    .select({ id: schema.shifts.id, startsAt: schema.shifts.startsAt, scribeId: schema.shifts.scribeId, providerId: schema.shifts.providerId })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.orgId, orgId),
        eq(schema.shifts.siteId, siteId),
        ne(schema.shifts.status, "cancelled"),
        eq(schema.shifts.draft, false),
        gte(schema.shifts.startsAt, `${addDays(date, -1)}T00:00:00.000Z`),
        lt(schema.shifts.startsAt, `${addDays(date, 2)}T00:00:00.000Z`),
      ),
    );
  return rows.filter((r) => localDate(r.startsAt, tz) === date && (scope === "all" || scope.includes(r.providerId)));
}

export async function declareEmergency(
  env: Bindings,
  by: { orgId: string; userId: string; name: string },
  input: SiteEmergencyInput,
  scope: ProviderScope,
  now = new Date(),
): Promise<EmergencyResult> {
  const { orgId } = by;
  const d = db(env.DB);
  const site = await d.select().from(schema.sites).where(and(eq(schema.sites.id, input.siteId), eq(schema.sites.orgId, orgId))).get();
  if (!site) return { ok: false, error: "not_found" };
  const date = localDate(now, site.timezone);
  const shifts = await todaysShifts(env, orgId, site.id, site.timezone, date, scope);
  // A Chief Scribe can only close a Site for their own Providers' Shifts: with none today, nothing to do.
  if (scope !== "all" && !shifts.length) return { ok: false, error: "nobody_in_scope" };

  const res = await createClosure(
    env,
    orgId,
    { kind: "site_closure", name: `Emergency: ${site.name}`, startDate: date, endDate: date, affected: "cancel", siteId: site.id, providerId: null },
    scope,
    by.userId,
    { quiet: true },
  );
  const id = newId("emg");
  await d.insert(em).values({ id, orgId, siteId: site.id, date, message: input.message, closureId: res.closure.id, cancelled: res.cancelled, createdBy: by.userId, createdByName: by.name });

  const scribeIds = [...new Set(shifts.flatMap((s) => (s.scribeId ? [s.scribeId] : [])))];
  const providerIds = [...new Set(shifts.map((s) => s.providerId))];
  const [scribes, providers] = await Promise.all([
    scribeIds.length ? d.select({ id: schema.scribes.id, name: schema.scribes.name, userId: schema.scribes.userId }).from(schema.scribes).where(inArray(schema.scribes.id, scribeIds)) : [],
    providerIds.length ? d.select({ id: schema.providers.id, name: schema.providers.name, email: schema.providers.email }).from(schema.providers).where(inArray(schema.providers.id, providerIds)) : [],
  ]);
  const tokens = new Map<string, string>();
  const rows = [
    ...scribes.map((s) => ({ emergencyId: id, kind: "scribe" as const, personId: s.id, name: s.name, unreachable: !s.userId, tokenHash: null as string | null })),
    ...(await Promise.all(
      providers.map(async (p) => {
        const token = newToken();
        tokens.set(p.id, token);
        return { emergencyId: id, kind: "provider" as const, personId: p.id, name: p.name, unreachable: !p.email, tokenHash: await sha256Hex(token) };
      }),
    )),
  ];
  for (let i = 0; i < rows.length; i += 10) await d.insert(rc).values(rows.slice(i, i + 10));

  await tellScribes(env, orgId, id, site.name, input.message, scribes.map((s) => s.id), "");
  const admin = await adminName(env, orgId);
  for (const p of providers) if (p.email) await emailProvider(env, orgId, id, { ...p, email: p.email }, site.name, date, input.message, tokens.get(p.id)!, admin, "");
  return { ok: true, id, cancelled: res.cancelled, scribes: scribes.length, providers: providers.length };
}

async function tellScribes(env: Bindings, orgId: string, id: string, siteName: string, message: string, scribeIds: string[], again: string) {
  if (!scribeIds.length) return;
  await notify(env, {
    orgId,
    to: { scribeIds },
    kind: "site_emergency",
    title: `${again}${siteName} is closed today`,
    body: message,
    link: "/",
    dedupeKey: `emergency:${id}:${again ? Date.now() : "first"}`,
    urgent: true,
  });
}

async function ackUrl(env: Bindings, orgId: string, token: string) {
  return `${await companyAppUrl(env, orgId)}/emergency/${token}`;
}

async function emailProvider(env: Bindings, orgId: string, id: string, p: { id: string; name: string; email: string }, siteName: string, date: string, message: string, token: string, admin: string, again: string) {
  await deliver(env, {
    orgId,
    kind: "provider_notice",
    to: p.email,
    toName: p.name,
    subject: `${again}${siteName} is closed today (${date})`,
    body: `Hello ${p.name},\n\n${siteName} is closed today. ${message}\n\nYour scribe shifts there today are cancelled.\n\nPlease confirm you got this: ${await ackUrl(env, orgId, token)}\n\nThanks,\n${admin}`,
    subjectId: id,
    dedupeKey: `emergency:${id}:${p.id}:${again ? Date.now() : "first"}`,
  });
}

/** Reminds everyone who hasn't read it yet. Providers get a new confirmation link. */
export async function remindUnread(env: Bindings, orgId: string, id: string): Promise<{ scribes: number; providers: number } | null> {
  const d = db(env.DB);
  const e = await d.select({ id: em.id, date: em.date, message: em.message, siteName: schema.sites.name }).from(em).innerJoin(schema.sites, eq(schema.sites.id, em.siteId)).where(and(eq(em.id, id), eq(em.orgId, orgId))).get();
  if (!e) return null;
  const unread = await d.select().from(rc).where(and(eq(rc.emergencyId, id), isNull(rc.readAt), eq(rc.unreachable, false)));
  const scribes = unread.filter((r) => r.kind === "scribe").map((r) => r.personId);
  await tellScribes(env, orgId, id, e.siteName, e.message, scribes, "Reminder: ");
  const provIds = unread.filter((r) => r.kind === "provider").map((r) => r.personId);
  const provs = provIds.length ? await d.select({ id: schema.providers.id, name: schema.providers.name, email: schema.providers.email }).from(schema.providers).where(inArray(schema.providers.id, provIds)) : [];
  const admin = await adminName(env, orgId);
  let sent = 0;
  for (const p of provs) {
    if (!p.email) continue;
    const token = newToken();
    await d.update(rc).set({ tokenHash: await sha256Hex(token) }).where(and(eq(rc.emergencyId, id), eq(rc.kind, "provider"), eq(rc.personId, p.id)));
    await emailProvider(env, orgId, id, { ...p, email: p.email }, e.siteName, e.date, e.message, token, admin, "Reminder: ");
    sent++;
  }
  return { scribes: scribes.length, providers: sent };
}

/** Recent Site Emergencies (today and the 6 days before), with who has read them. */
export async function listEmergencies(env: Bindings, orgId: string, today: string): Promise<SiteEmergencyView[]> {
  const d = db(env.DB);
  const rows = await d
    .select({ id: em.id, siteId: em.siteId, siteName: schema.sites.name, date: em.date, message: em.message, closureId: em.closureId, cancelled: em.cancelled, createdByName: em.createdByName, createdAt: em.createdAt })
    .from(em)
    .innerJoin(schema.sites, eq(schema.sites.id, em.siteId))
    .where(and(eq(em.orgId, orgId), gte(em.date, addDays(today, -6))))
    .orderBy(desc(em.createdAt))
    .limit(20);
  if (!rows.length) return [];
  const recips = await d
    .select({ emergencyId: rc.emergencyId, kind: rc.kind, personId: rc.personId, name: rc.name, readAt: rc.readAt, unreachable: rc.unreachable })
    .from(rc)
    .where(inArray(rc.emergencyId, rows.map((r) => r.id)));
  return rows.map((r) => ({
    ...r,
    recipients: recips.filter((x) => x.emergencyId === r.id).map(({ emergencyId: _e, ...x }) => x).sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)),
  }));
}

/** A Scribe's Site Emergencies from yesterday on (portal banner). */
export async function myEmergencies(env: Bindings, orgId: string, scribeId: string, today: string): Promise<PortalEmergency[]> {
  return db(env.DB)
    .select({ id: em.id, siteName: schema.sites.name, date: em.date, message: em.message, readAt: rc.readAt })
    .from(rc)
    .innerJoin(em, eq(em.id, rc.emergencyId))
    .innerJoin(schema.sites, eq(schema.sites.id, em.siteId))
    .where(and(eq(em.orgId, orgId), eq(rc.kind, "scribe"), eq(rc.personId, scribeId), gte(em.date, addDays(today, -1))))
    .orderBy(desc(em.createdAt));
}

export async function scribeRead(env: Bindings, orgId: string, id: string, scribeId: string): Promise<boolean> {
  const own = await db(env.DB).select({ id: em.id }).from(em).where(and(eq(em.id, id), eq(em.orgId, orgId))).get();
  if (!own) return false;
  const res = await db(env.DB)
    .update(rc)
    .set({ readAt: nowIso() })
    .where(and(eq(rc.emergencyId, id), eq(rc.kind, "scribe"), eq(rc.personId, scribeId), isNull(rc.readAt)))
    .returning({ id: rc.personId });
  return res.length > 0 || !!own;
}

/** Public page for Providers: what happened, and whether they already confirmed. */
export async function providerView(env: Bindings, token: string): Promise<{ orgId: string; emergencyId: string; siteName: string; date: string; message: string; providerName: string; readAt: string | null } | null> {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
  const row = await db(env.DB)
    .select({ orgId: em.orgId, emergencyId: em.id, siteName: schema.sites.name, date: em.date, message: em.message, providerName: rc.name, readAt: rc.readAt })
    .from(rc)
    .innerJoin(em, eq(em.id, rc.emergencyId))
    .innerJoin(schema.sites, eq(schema.sites.id, em.siteId))
    .where(and(eq(rc.tokenHash, await sha256Hex(token)), inActiveCompany(em.orgId)))
    .get();
  return row ?? null;
}

export async function providerRead(env: Bindings, token: string): Promise<{ orgId: string; emergencyId: string } | null> {
  const v = await providerView(env, token);
  if (!v) return null;
  await db(env.DB).update(rc).set({ readAt: nowIso() }).where(and(eq(rc.tokenHash, await sha256Hex(token)), isNull(rc.readAt)));
  return { orgId: v.orgId, emergencyId: v.emergencyId };
}
