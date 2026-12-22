/**
 * What the owner console shows about companies, and suspending, resuming and closing them
 * (docs/adr/0071). Reads across companies on purpose: only requireStaff() routes call it. It gives
 * counts, dates and the managers to contact, never a company's schedules, people or messages; those
 * need support access (owner/support.ts).
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, max, ne, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { ACTIVE_WORKER_DAYS, MANAGER_ROLES, type CompanyNumbersInput, type CompanyStatus, type OwnerCompanyDetail, type OwnerCompanyRow, type OwnerErrorView, type OwnerHealth, type OwnerSignUp } from "@scribe-ops/shared";
import { recordActivity } from "../activity/record";
import { companyUrl, multiCompany } from "../company/address";
import { companyNumbers, numberViews, setCompanyNumbers, type SetNumbersResult } from "../company/numbers";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { emitLive } from "../live/hub";
import { jobViews } from "../ops/heartbeat";
import { usageView } from "../ops/usage";
import { roleLabeller } from "../roles/service";
import { setupProgress } from "../setup/progress";
import { ownerLog } from "./log";
import { activeGrant, endGrants, supportUntil } from "./support";
import type { Staff } from "./staff";

const { orgs, users, shifts, sessions, activityLog, opsErrors } = schema;

const latest = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : (a ?? b));

/** Every company, or the one asked for. Newest first. */
export async function ownerCompanies(env: Bindings, onlyId?: string, now = new Date()): Promise<OwnerCompanyRow[]> {
  const d = db(env.DB);
  const since = new Date(now.getTime() - ACTIVE_WORKER_DAYS * 86_400_000).toISOString();
  const rows = await d.select({ id: orgs.id, name: orgs.name, slug: orgs.slug, status: orgs.status, createdAt: orgs.createdAt }).from(orgs).where(onlyId ? eq(orgs.id, onlyId) : undefined).orderBy(desc(orgs.createdAt), orgs.name);
  if (!rows.length) return [];
  const only = (col: SQLiteColumn) => (onlyId ? eq(col, onlyId) : undefined);
  const [managers, workers, seen, acted, setup, support] = await Promise.all([
    d.select({ orgId: users.orgId, n: sql<number>`count(*)` }).from(users).where(and(only(users.orgId), inArray(users.role, [...MANAGER_ROLES]), isNull(users.removedAt))).groupBy(users.orgId),
    d
      .select({ orgId: shifts.orgId, n: sql<number>`count(distinct ${shifts.scribeId})` })
      .from(shifts)
      .where(and(only(shifts.orgId), eq(shifts.status, "assigned"), eq(shifts.draft, false), isNotNull(shifts.scribeId), gte(shifts.startsAt, since), lt(shifts.startsAt, now.toISOString())))
      .groupBy(shifts.orgId),
    d.select({ orgId: users.orgId, at: max(sessions.lastSeenAt) }).from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(only(users.orgId)).groupBy(users.orgId),
    d.select({ orgId: activityLog.orgId, at: max(activityLog.createdAt) }).from(activityLog).where(and(only(activityLog.orgId), ne(activityLog.actorType, "system"))).groupBy(activityLog.orgId),
    setupProgress(env.DB, rows.map((r) => r.id)),
    supportUntil(env, now.getTime()),
  ]);
  const by = <T extends { orgId: string }>(list: T[]) => new Map(list.map((r) => [r.orgId, r]));
  const m = by(managers), w = by(workers), s = by(seen), a = by(acted);
  return rows.map((r) => {
    const at = s.get(r.id)?.at;
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      url: multiCompany(env) && r.slug ? companyUrl(env, r.slug) : null,
      status: r.status,
      createdAt: r.createdAt,
      managers: m.get(r.id)?.n ?? 0,
      activeWorkers: w.get(r.id)?.n ?? 0,
      lastActiveAt: latest(at ? new Date(at).toISOString() : null, a.get(r.id)?.at ?? null),
      setup: setup.get(r.id) ?? null,
      supportUntil: support.get(r.id) ?? null,
    };
  });
}

/** Recent errors: one company's, or every company's and the app's own. */
export async function ownerErrors(DB: D1Database, orgId?: string, limit = 20): Promise<OwnerErrorView[]> {
  const rows = await db(DB).select({ e: opsErrors, company: orgs.name }).from(opsErrors).leftJoin(orgs, eq(orgs.id, opsErrors.orgId)).where(orgId ? eq(opsErrors.orgId, orgId) : undefined).orderBy(desc(opsErrors.lastAt)).limit(limit);
  return rows.map(({ e, company }) => ({ id: e.id, where: e.where, message: e.message, count: e.count, firstAt: e.firstAt, lastAt: e.lastAt, company: e.orgId && company ? { id: e.orgId, name: company } : null }));
}

export async function ownerCompany(env: Bindings, orgId: string, now = new Date()): Promise<OwnerCompanyDetail | null> {
  const d = db(env.DB);
  const [row] = await ownerCompanies(env, orgId, now);
  if (!row) return null;
  const since = new Date(now.getTime() - ACTIVE_WORKER_DAYS * 86_400_000).toISOString();
  const [org, contacts, label, counts, usage, jobs, errors, starters, grant, log, numbers] = await Promise.all([
    d.select({ timezone: orgs.timezone, signInDomains: orgs.signInDomains }).from(orgs).where(eq(orgs.id, orgId)).get(),
    d
      .select({ name: users.name, email: users.email, role: users.role, roleId: users.roleId })
      .from(users)
      .where(and(eq(users.orgId, orgId), inArray(users.role, ["account_manager", "senior_chief"]), isNull(users.removedAt)))
      .orderBy(users.role, users.name)
      .limit(10),
    roleLabeller(d, orgId),
    d
      .select({
        workers: sql<number>`(SELECT count(*) FROM scribes WHERE org_id = ${orgId} AND active = 1)`,
        providers: sql<number>`(SELECT count(*) FROM providers WHERE org_id = ${orgId})`,
        sites: sql<number>`(SELECT count(*) FROM sites WHERE org_id = ${orgId})`,
        shiftsLast30: sql<number>`(SELECT count(*) FROM shifts WHERE org_id = ${orgId} AND draft = 0 AND status <> 'cancelled' AND starts_at >= ${since} AND starts_at < ${now.toISOString()})`,
      })
      .from(orgs)
      .where(eq(orgs.id, orgId))
      .get(),
    usageView(env, orgId, now),
    d.select({ at: schema.jobRuns.lastFinishedAt, list: schema.jobRuns.lastOrgs }).from(schema.jobRuns),
    ownerErrors(env.DB, orgId, 10),
    starterOf(env.DB, orgId),
    activeGrant(env.DB, orgId, now.getTime()),
    ownerLog(env.DB, { orgId, limit: 20 }),
    numberViews(env, orgId),
  ]);
  return {
    ...row,
    timezone: org!.timezone,
    signInDomains: org!.signInDomains ?? [],
    contacts: contacts.map((c) => ({ name: c.name, email: c.email, role: label(c) })),
    counts: counts ?? { workers: 0, providers: 0, sites: 0, shiftsLast30: 0 },
    numbers,
    emails: usage.metrics.find((m) => m.metric === "gmail_sends") ?? null,
    lastJobAt: jobs.filter((j) => j.list?.includes(`"${orgId}"`)).reduce<string | null>((x, j) => latest(x, j.at), null),
    errors,
    startedBy: starters.get(orgId) ?? null,
    support: grant ? { id: grant.id, grantedBy: grant.grantedByName, reason: grant.reason, endsAt: grant.endsAt } : null,
    log,
  };
}

const DONE: Record<CompanyStatus, string> = { active: "Resumed", suspended: "Suspended", closed: "Closed" };
const FOR_THEM: Record<CompanyStatus, string> = { active: "Roster support turned your company back on", suspended: "Roster support suspended your company", closed: "Roster support closed your company" };

/**
 * Suspend, resume, close or reopen. Nothing is deleted: suspended and closed companies' people are
 * refused on every request, and their jobs, messages and public links stop (company/active.ts).
 * Closing also signs everyone out and ends support access. False when it already has that status.
 */
export async function setCompanyStatus(env: Bindings, staff: Staff, orgId: string, status: CompanyStatus): Promise<{ changed: boolean; summary: string }> {
  const d = db(env.DB);
  const before = await d.select({ status: orgs.status, name: orgs.name }).from(orgs).where(eq(orgs.id, orgId)).get();
  if (!before) return { changed: false, summary: "" };
  const summary = `${before.status === "closed" && status === "active" ? "Reopened" : DONE[status]} ${before.name}`;
  const changed = await d.update(orgs).set({ status }).where(and(eq(orgs.id, orgId), ne(orgs.status, status))).returning({ id: orgs.id });
  if (!changed.length) return { changed: false, summary };
  if (status !== "active") await endGrants(env.DB, orgId, `${staff.name} (Roster)`);
  if (status === "closed") await d.delete(sessions).where(inArray(sessions.userId, d.select({ id: users.id }).from(users).where(eq(users.orgId, orgId))));
  await recordActivity(env, { orgId, actor: { type: "system", userId: null, name: `${staff.name} (Roster support)` }, action: `company.${status}`, entityType: "settings", entityId: null, summary: FOR_THEM[status], subject: null });
  // Open pages ask again who they are, so people see the notice without waiting for their next click.
  await emitLive(env, orgId, { entity: "schedule_settings", id: "company-status", op: "update" }).catch(() => undefined);
  return { changed: true, summary };
}

/**
 * Gives a company its own text and WhatsApp numbers, or puts it back on the shared ones (docs/adr/0073).
 * `did` says what they are now, for the staff log; null when nothing changed.
 */
export async function assignNumbers(env: Bindings, staff: Staff, orgId: string, input: CompanyNumbersInput): Promise<Exclude<SetNumbersResult, { ok: true }> | { ok: true; did: string | null }> {
  const before = await companyNumbers(env, orgId);
  if (before.smsNumber === input.smsNumber && before.whatsappPhoneNumberId === input.whatsappPhoneNumberId && before.whatsappNumber === input.whatsappNumber) return { ok: true, did: null };
  const res = await setCompanyNumbers(env, orgId, input);
  if (!res.ok) return res;
  const did = `texts ${input.smsNumber ?? "shared"}, WhatsApp ${input.whatsappNumber ?? "shared"}`;
  await recordActivity(env, { orgId, actor: { type: "system", userId: null, name: `${staff.name} (Roster support)` }, action: "company.numbers", entityType: "settings", entityId: null, summary: `Roster support set your messaging numbers: ${did}`, subject: null });
  await emitLive(env, orgId, { entity: "company", id: orgId, op: "update" }).catch(() => undefined);
  return { ok: true, did };
}

/** Who started each company (orgs.created_by_user_id), keyed by company. */
async function starterOf(DB: D1Database, orgId?: string): Promise<Map<string, { name: string; email: string }>> {
  const rows = await db(DB)
    .select({ orgId: orgs.id, name: users.name, email: users.email })
    .from(orgs)
    .innerJoin(users, and(eq(users.id, orgs.createdByUserId), eq(users.orgId, orgs.id)))
    .where(orgId ? eq(orgs.id, orgId) : undefined);
  return new Map(rows.map((r) => [r.orgId, { name: r.name, email: r.email }]));
}

/** Companies someone started themselves, newest first. Sign-up is open to anyone, so staff look here for ones that don't belong. */
export async function ownerSignUps(env: Bindings): Promise<OwnerSignUp[]> {
  const [companies, starters] = await Promise.all([ownerCompanies(env), starterOf(env.DB)]);
  return companies.flatMap((c) => {
    const startedBy = starters.get(c.id);
    return startedBy ? [{ ...c, startedBy }] : [];
  });
}

/** The whole site: jobs, Cloudflare's daily limits and errors. Gmail's limit is per company, so it's on the company's page. */
export async function ownerHealth(env: Bindings, now = new Date()): Promise<OwnerHealth> {
  const [jobs, usage, errors] = await Promise.all([jobViews(env, now), usageView(env, "", now), ownerErrors(env.DB, undefined, 50)]);
  return { jobs, usage: { ...usage, metrics: usage.metrics.filter((m) => m.metric !== "gmail_sends") }, errors };
}
