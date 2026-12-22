/**
 * Automation rules (AI8, docs/adr/0022). Runs every 5 minutes from the assistant trigger
 * (no new cron). Each rule looks at what matches its trigger now, acts once on anything new,
 * and remembers it in automation_rule_hits. A rule's first run only records what already
 * matches, so turning a rule on never floods anyone about old events.
 */
import { and, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { RULE_TRIGGER_LABELS, type RuleAction, type RuleTrigger } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify, SENIOR_MANAGERS, type Recipients } from "../notifications/notify";
import { orgFlagOn } from "../ops/flags";
import { createTask } from "../assistant/apply";
import { emitLive } from "../live/hub";
import { addDays, dateIn, shiftLabel } from "../assistant/util";
import { alias } from "drizzle-orm/sqlite-core";
import { missingClockIns } from "../attendance/service";
import { orgZone } from "../org-zone";

/** Something a trigger matched. */
export interface RuleMatch {
  /** Stable per event, e.g. the Drop Request id, or "scr_1:2027-03-14" for a Last Day Available. */
  key: string;
  /** One line for the notification or Task, e.g. "Sam Rivera went On Probation". */
  title: string;
  link: string;
  scribeId: string | null;
  shiftId: string | null;
}

/** Triggers whose condition can end (probation lifted): their hits are forgotten then, so the rule fires again next time. */
const STATE_TRIGGERS: ReadonlySet<RuleTrigger> = new Set(["scribe_on_probation", "scribe_deactivated"]);

const CHUNK = 80;

/** Which keys to act on now, and which stale state keys to forget. Pure, for tests. */
export function plan<M extends RuleMatch>(matches: M[], seen: Set<string>, trigger: RuleTrigger, primed: boolean): { act: M[]; record: M[]; forget: string[] } {
  const fresh = matches.filter((m) => !seen.has(m.key));
  const current = new Set(matches.map((m) => m.key));
  const forget = STATE_TRIGGERS.has(trigger) ? [...seen].filter((k) => !current.has(k)) : [];
  return primed ? { act: fresh, record: [], forget } : { act: [], record: fresh, forget };
}

export async function findMatches(env: Bindings, orgId: string, trigger: RuleTrigger, now: Date): Promise<RuleMatch[]> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const sc = schema.scribes;
  switch (trigger) {
    case "scribe_on_probation":
    case "scribe_deactivated": {
      const rows = await d
        .select({ id: sc.id, name: sc.name })
        .from(sc)
        .where(and(eq(sc.orgId, orgId), trigger === "scribe_on_probation" ? and(eq(sc.onProbation, true), eq(sc.active, true)) : eq(sc.active, false)))
        .limit(500);
      const what = trigger === "scribe_on_probation" ? "went On Probation" : "was made inactive";
      return rows.map((r) => ({ key: r.id, title: `${r.name} ${what}`, link: `/scribes?id=${r.id}`, scribeId: r.id, shiftId: null }));
    }
    case "scribe_last_day_set": {
      const rows = await d
        .select({ id: sc.id, name: sc.name, lda: sc.lastDayAvailable })
        .from(sc)
        .where(and(eq(sc.orgId, orgId), eq(sc.active, true), isNotNull(sc.lastDayAvailable), gte(sc.lastDayAvailable, dateIn(now, zone))))
        .limit(500);
      return rows.map((r) => ({ key: `${r.id}:${r.lda}`, title: `${r.name}'s Last Day Available is ${r.lda}`, link: `/scribes?id=${r.id}`, scribeId: r.id, shiftId: null }));
    }
    case "call_out": {
      const dr = schema.dropRequests;
      const rows = await d
        .select({ id: dr.id, shiftId: dr.shiftId, scribeId: dr.scribeId, name: sc.name })
        .from(dr)
        .innerJoin(sc, eq(sc.id, dr.scribeId))
        .where(and(eq(dr.orgId, orgId), eq(dr.isCallOut, true), gte(dr.createdAt, new Date(now.getTime() - 7 * 86_400_000).toISOString())))
        .limit(200);
      return rows.map((r) => ({ key: r.id, title: `${r.name} called out`, link: "/coverage", scribeId: r.scribeId, shiftId: r.shiftId }));
    }
    case "time_off_requested": {
      const to = schema.timeOffRequests;
      const rows = await d
        .select({ id: to.id, scribeId: to.scribeId, name: sc.name, start: to.startDate, end: to.endDate })
        .from(to)
        .innerJoin(sc, eq(sc.id, to.scribeId))
        .where(and(eq(to.orgId, orgId), gte(to.createdAt, new Date(now.getTime() - 14 * 86_400_000).toISOString())))
        .limit(200);
      return rows.map((r) => ({
        key: r.id,
        title: `${r.name} asked for time off, ${r.start === r.end ? r.start : `${r.start} to ${r.end}`}`,
        link: "/time-off",
        scribeId: r.scribeId,
        shiftId: null,
      }));
    }
    case "open_shift_soon": {
      const sh = schema.shifts;
      const rows = await d
        .select({ id: sh.id, startsAt: sh.startsAt, endsAt: sh.endsAt, siteName: schema.sites.name, timezone: schema.sites.timezone, providerName: schema.providers.name })
        .from(sh)
        .innerJoin(schema.sites, eq(schema.sites.id, sh.siteId))
        .innerJoin(schema.providers, eq(schema.providers.id, sh.providerId))
        .where(
          and(
            eq(sh.orgId, orgId),
            eq(sh.status, "open"),
            eq(sh.draft, false),
            gte(sh.startsAt, now.toISOString()),
            lt(sh.startsAt, new Date(now.getTime() + 2 * 86_400_000).toISOString()),
          ),
        )
        .limit(200);
      return rows.map((r) => ({ key: r.id, title: `Still open: ${shiftLabel(r)}`, link: `/?view=day&date=${r.startsAt.slice(0, 10)}`, scribeId: null, shiftId: r.id }));
    }
    // Round two, workstream 7 (AI3, docs/adr/0031).
    case "missed_clock_in": {
      const rows = await missingClockIns(d, orgId, now.getTime());
      return rows.slice(0, 200).map((r) => ({ key: r.shiftId, title: `${r.scribeName} hasn't clocked in`, link: `/?shift=${r.shiftId}`, scribeId: r.scribeId, shiftId: r.shiftId }));
    }
    case "late_correction": {
      const tc = schema.timeCardCorrections;
      const rows = await d
        .select({ id: tc.id, scribeId: tc.scribeId, shiftId: tc.shiftId, name: sc.name, workDate: tc.workDate })
        .from(tc)
        .innerJoin(sc, eq(sc.id, tc.scribeId))
        .where(and(eq(tc.orgId, orgId), eq(tc.late, true), gte(tc.createdAt, new Date(now.getTime() - 14 * 86_400_000).toISOString())))
        .limit(200);
      return rows.map((r) => ({ key: r.id, title: `${r.name} sent a late time card correction for ${r.workDate}`, link: "/time-cards", scribeId: r.scribeId, shiftId: r.shiftId }));
    }
    case "requirement_expiring": {
      const sr = schema.scribeRequirements;
      const today = dateIn(now, zone);
      const rows = await d
        .select({ scribeId: sr.scribeId, typeId: sr.typeId, expiresOn: sr.expiresOn, name: sc.name, type: schema.requirementTypes.name })
        .from(sr)
        .innerJoin(sc, eq(sc.id, sr.scribeId))
        .innerJoin(schema.requirementTypes, eq(schema.requirementTypes.id, sr.typeId))
        .where(and(eq(sr.orgId, orgId), eq(sc.active, true), isNotNull(sr.expiresOn), gte(sr.expiresOn, today), lt(sr.expiresOn, addDays(today, 31))))
        .limit(200);
      return rows.map((r) => ({
        key: `${r.scribeId}:${r.typeId}:${r.expiresOn}`,
        title: `${r.name}'s ${r.type} expires ${r.expiresOn}`,
        link: `/scribes/${r.scribeId}`,
        scribeId: r.scribeId,
        shiftId: null,
      }));
    }
    case "swap_proposed": {
      const sw = schema.shiftSwaps;
      const to = alias(sc, "to_scribe");
      const rows = await d
        .select({ id: sw.id, fromId: sw.fromScribeId, from: sc.name, to: to.name, shiftId: sw.fromShiftId })
        .from(sw)
        .innerJoin(sc, eq(sc.id, sw.fromScribeId))
        .innerJoin(to, eq(to.id, sw.toScribeId))
        .where(and(eq(sw.orgId, orgId), gte(sw.createdAt, new Date(now.getTime() - 7 * 86_400_000).toISOString())))
        .limit(200);
      return rows.map((r) => ({ key: r.id, title: `${r.from} and ${r.to} proposed a shift swap`, link: "/coverage", scribeId: r.fromId, shiftId: r.shiftId }));
    }
  }
}

/** Chief Scribes over the Divisions this scribe works in (their shifts from 60 days back to 30 ahead), or of the shift's Provider. */
async function chiefsFor(env: Bindings, orgId: string, m: RuleMatch, now: Date): Promise<string[]> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const sh = schema.shifts;
  const where = m.shiftId
    ? eq(sh.id, m.shiftId)
    : m.scribeId
      ? and(eq(sh.scribeId, m.scribeId), gte(sh.startsAt, new Date(now.getTime() - 60 * 86_400_000).toISOString()), lt(sh.startsAt, addDays(dateIn(now, zone), 30)))
      : undefined;
  if (!where) return [];
  const rows = await d
    .selectDistinct({ id: schema.users.id })
    .from(sh)
    .innerJoin(schema.providers, eq(schema.providers.id, sh.providerId))
    .innerJoin(schema.managerDivisions, eq(schema.managerDivisions.divisionId, schema.providers.divisionId))
    .innerJoin(schema.users, eq(schema.users.id, schema.managerDivisions.userId))
    .where(and(eq(sh.orgId, orgId), where, eq(schema.users.role, "chief_scribe"), sql`${schema.users.removedAt} is null`));
  return rows.map((r) => r.id);
}

async function act(env: Bindings, orgId: string, rule: { id: string; action: RuleAction; targetUserId: string | null; trigger: RuleTrigger }, m: RuleMatch, now: Date) {
  if (rule.action === "create_task") {
    const task = await createTask(env, orgId, { title: `Follow up: ${m.title}`.slice(0, 140), details: `Added by the rule “${RULE_TRIGGER_LABELS[rule.trigger]}”.`, scribeId: m.scribeId, shiftId: m.shiftId }, "manual");
    await emitLive(env, orgId, { entity: "task", id: task.id, op: "create" });
    return;
  }
  let to: Recipients;
  if (rule.action === "notify_seniors") to = SENIOR_MANAGERS;
  else if (rule.action === "notify_user") to = { userIds: rule.targetUserId ? [rule.targetUserId] : [] };
  else {
    const chiefs = await chiefsFor(env, orgId, m, now);
    // No Chief Scribe found (e.g. a new scribe with no shifts): tell the senior roles instead, so it isn't lost.
    to = chiefs.length ? { userIds: chiefs } : SENIOR_MANAGERS;
  }
  await notify(env, { orgId, to, kind: "automation_rule", title: m.title, body: `From your rule: ${RULE_TRIGGER_LABELS[rule.trigger]}.`, link: m.link, dedupeKey: `rule:${rule.id}:${m.key}` });
}

export async function runAutomationRules(env: Bindings, orgId: string, now = new Date()): Promise<number> {
  if (!(await orgFlagOn(env, orgId, "automation_rules"))) return 0;
  const d = db(env.DB);
  const ar = schema.automationRules;
  const hits = schema.automationRuleHits;
  const rules = await d.select().from(ar).where(and(eq(ar.orgId, orgId), eq(ar.enabled, true)));
  let acted = 0;
  const cache = new Map<RuleTrigger, RuleMatch[]>();
  for (const rule of rules) {
    if (!cache.has(rule.trigger)) cache.set(rule.trigger, await findMatches(env, orgId, rule.trigger, now));
    const matches = cache.get(rule.trigger)!;
    const seen = new Set((await d.select({ key: hits.key }).from(hits).where(eq(hits.ruleId, rule.id))).map((h) => h.key));
    const p = plan(matches, seen, rule.trigger, !!rule.primedAt);
    // At most 20 actions per rule per run keeps each run short; the rest go next time.
    for (const m of p.act.slice(0, 20)) {
      const res = await d.insert(hits).values({ ruleId: rule.id, key: m.key, acted: true }).onConflictDoNothing().returning({ key: hits.key });
      if (!res[0]) continue;
      await act(env, orgId, rule, m, now);
      await d.insert(schema.automationLog).values({ id: newId("aut"), orgId, kind: "rule_fired", subjectId: rule.id });
      acted++;
    }
    for (let i = 0; i < p.record.length; i += 20) {
      await d.insert(hits).values(p.record.slice(i, i + 20).map((m) => ({ ruleId: rule.id, key: m.key, acted: false }))).onConflictDoNothing();
    }
    for (let i = 0; i < p.forget.length; i += CHUNK) {
      await d.delete(hits).where(and(eq(hits.ruleId, rule.id), inArray(hits.key, p.forget.slice(i, i + CHUNK))));
    }
    if (!rule.primedAt) await d.update(ar).set({ primedAt: nowIso() }).where(eq(ar.id, rule.id));
  }
  return acted;
}
