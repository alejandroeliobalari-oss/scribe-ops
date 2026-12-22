/**
 * Provider tools (workstream 7, docs/adr/0019): onboarding checklist (PRO6), needed skills
 * (PEO6), satisfaction pulse (PRO4), read-only schedule link (PRO5) and the preference sheet
 * "Updated" badge (PRO3). Links carry a random token; only its SHA-256 is stored.
 */
import { inActiveCompany } from "../company/active";
import { and, asc, desc, eq, gte, lt, lte } from "drizzle-orm";
import { pulsePeriod, type ProviderToolsView, type PublicProviderSchedule, type PublicPulse } from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { newToken, sha256Hex } from "../auth/session";
import { dateIn } from "../assistant/util";
import { deliver } from "../email/outbox";
import { orgFlagOn } from "../ops/flags";
import { getReportSettings } from "../metrics/settings";
import { orgZone } from "../org-zone";
import { companyAppUrl } from "../company/identity";

const { providers, providerPulses: pp, shifts } = schema;
const DAY_MS = 86_400_000;

/** End of the Scribe's last finished Shift with this Provider, or null if none. */
export async function lastShiftEndWith(d: DB, orgId: string, scribeId: string, providerId: string): Promise<string | null> {
  const row = await d
    .select({ endsAt: shifts.endsAt })
    .from(shifts)
    .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), eq(shifts.providerId, providerId), eq(shifts.status, "assigned"), lt(shifts.endsAt, nowIso())))
    .orderBy(desc(shifts.endsAt))
    .limit(1)
    .get();
  return row?.endsAt ?? null;
}

export async function providerTools(d: DB, orgId: string, providerId: string): Promise<ProviderToolsView | null> {
  const p = await d.select().from(providers).where(and(eq(providers.id, providerId), eq(providers.orgId, orgId))).get();
  if (!p) return null;
  const pulses = await d
    .select({ id: pp.id, period: pp.period, rating: pp.rating, comment: pp.comment, sentAt: pp.sentAt, answeredAt: pp.answeredAt })
    .from(pp)
    .where(and(eq(pp.orgId, orgId), eq(pp.providerId, providerId)))
    .orderBy(desc(pp.period))
    .limit(12);
  return {
    providerId,
    name: p.name,
    email: p.email,
    onboarding: p.onboarding ?? {},
    neededSkills: p.neededSkills ?? [],
    hasShareLink: !!p.shareTokenHash,
    shareLinkCreatedAt: p.shareTokenCreatedAt,
    pulses,
  };
}

/** A new read-only link (replacing any old one). The token is returned once and never stored. */
export async function createShareLink(env: Bindings, orgId: string, providerId: string): Promise<string | null> {
  const token = newToken();
  const res = await db(env.DB)
    .update(providers)
    .set({ shareTokenHash: await sha256Hex(token), shareTokenCreatedAt: nowIso() })
    .where(and(eq(providers.id, providerId), eq(providers.orgId, orgId)))
    .returning({ id: providers.id });
  return res.length ? `${await companyAppUrl(env, orgId)}/p/${token}` : null;
}

export async function publicSchedule(env: Bindings, token: string): Promise<PublicProviderSchedule | null> {
  if (!token || token.length < 20) return null;
  const d = db(env.DB);
  const p = await d.select().from(providers).where(and(eq(providers.shareTokenHash, await sha256Hex(token)), inActiveCompany(providers.orgId))).get();
  if (!p || !(await orgFlagOn(env, p.orgId, "provider_tools"))) return null;
  const org = await d.select({ name: schema.orgs.name }).from(schema.orgs).where(eq(schema.orgs.id, p.orgId)).get();
  const now = Date.now();
  const zone = await orgZone(d, p.orgId);
  const rows = await d
    .select({ startsAt: shifts.startsAt, endsAt: shifts.endsAt, timezone: schema.sites.timezone, siteName: schema.sites.name, scribeName: schema.scribes.name, status: shifts.status })
    .from(shifts)
    .innerJoin(schema.sites, eq(schema.sites.id, shifts.siteId))
    .leftJoin(schema.scribes, eq(schema.scribes.id, shifts.scribeId))
    .where(
      and(
        eq(shifts.orgId, p.orgId),
        eq(shifts.providerId, p.id),
        eq(shifts.draft, false),
        gte(shifts.endsAt, new Date(now).toISOString()),
        lte(shifts.startsAt, new Date(now + 14 * DAY_MS).toISOString()),
      ),
    )
    .orderBy(asc(shifts.startsAt))
    .limit(60);
  return {
    providerName: p.name,
    orgName: org?.name ?? "Roster",
    // First names only: the provider needs to know who, not the Scribe's full details.
    shifts: rows
      .filter((r) => r.status !== "cancelled")
      .map((r) => ({ startsAt: r.startsAt, endsAt: r.endsAt, timezone: r.timezone || zone, siteName: r.siteName, scribeName: r.scribeName ? r.scribeName.split(/\s+/)[0]! : null })),
  };
}

// ---- Satisfaction pulse (PRO4) --------------------------------------------------

/** Makes this month's pulse for a Provider (once) and emails the link; returns the link. */
export async function sendPulse(env: Bindings, orgId: string, providerId: string, sentBy: string | null, now = new Date()): Promise<{ status: string; url: string } | null> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const p = await d.select().from(providers).where(and(eq(providers.id, providerId), eq(providers.orgId, orgId))).get();
  if (!p?.email) return null;
  const period = pulsePeriod(dateIn(now, zone));
  const token = newToken();
  const tokenHash = await sha256Hex(token);
  const existing = await d.select().from(pp).where(and(eq(pp.providerId, providerId), eq(pp.period, period))).get();
  if (existing?.answeredAt) return { status: "answered", url: "" };
  // A resend replaces the token: the old link stops working.
  if (existing) await d.update(pp).set({ tokenHash, sentAt: nowIso() }).where(eq(pp.id, existing.id));
  else await d.insert(pp).values({ id: newId("pls"), orgId, providerId, period, tokenHash, sentAt: nowIso() });
  const url = `${await companyAppUrl(env, orgId)}/pulse/${token}`;
  const first = p.name.replace(/^dr\.?\s+/i, "");
  const res = await deliver(env, {
    orgId,
    kind: "provider_pulse",
    to: p.email,
    toName: p.name,
    subject: "How is scribe support going this month?",
    body: `Hi ${first},\n\nOne quick question: how happy are you with your scribe support this month? It takes one tap.\n\n${url}\n\nThank you.`,
    subjectId: providerId,
    dedupeKey: existing ? null : `pulse:${providerId}:${period}`,
    sentBy,
  });
  return { status: res.status, url };
}

/** The monthly send (daily job, on the 1st to the 3rd): every Provider with an email and no pulse this month. */
export async function runMonthlyPulse(env: Bindings, orgId: string, now = new Date()): Promise<number> {
  const zone = await orgZone(db(env.DB), orgId);
  if (dateIn(now, zone).slice(8, 10) > "03" || !(await getReportSettings(db(env.DB), orgId)).providerPulseOn) return 0;
  const d = db(env.DB);
  const period = pulsePeriod(dateIn(now, zone));
  const list = await d.select({ id: providers.id, email: providers.email }).from(providers).where(eq(providers.orgId, orgId));
  const done = new Set((await d.select({ id: pp.providerId }).from(pp).where(and(eq(pp.orgId, orgId), eq(pp.period, period)))).map((r) => r.id));
  let sent = 0;
  // Free plan: keep each run light (20 a day); the rest go out on the next days' runs.
  for (const p of list.filter((x) => x.email && !done.has(x.id)).slice(0, 20)) {
    if (await sendPulse(env, orgId, p.id, null, now)) sent += 1;
  }
  return sent;
}

async function pulseByToken(env: Bindings, token: string) {
  if (!token || token.length < 20) return null;
  const d = db(env.DB);
  const row = await d.select().from(pp).where(and(eq(pp.tokenHash, await sha256Hex(token)), inActiveCompany(pp.orgId))).get();
  if (!row) return null;
  const [p, org] = await Promise.all([
    d.select({ name: providers.name }).from(providers).where(eq(providers.id, row.providerId)).get(),
    d.select({ name: schema.orgs.name }).from(schema.orgs).where(eq(schema.orgs.id, row.orgId)).get(),
  ]);
  return { row, providerName: p?.name ?? "", orgName: org?.name ?? "Roster" };
}

export async function publicPulse(env: Bindings, token: string): Promise<PublicPulse | null> {
  const x = await pulseByToken(env, token);
  return x ? { providerName: x.providerName, orgName: x.orgName, period: x.row.period, answered: !!x.row.answeredAt } : null;
}

export async function answerPulse(env: Bindings, token: string, rating: number, comment?: string): Promise<"ok" | "not_found" | "answered"> {
  const x = await pulseByToken(env, token);
  if (!x) return "not_found";
  if (x.row.answeredAt) return "answered";
  await db(env.DB).update(pp).set({ rating, comment: comment || null, answeredAt: nowIso() }).where(eq(pp.id, x.row.id));
  return "ok";
}
