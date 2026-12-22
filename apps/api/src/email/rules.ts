/**
 * Email rules engine (docs/adr/0038). A shift change (who's on it) becomes one or more triggers;
 * every enabled rule for those triggers whose conditions hold sends its template to its
 * recipients, right away or after a delay (queued, checked again when due). Days-before rules
 * run in the hourly email cron. Facts such as "was the provider told it was open" are read once
 * per change, before anything is sent, so two rules can't see each other's emails.
 */
import { inActiveCompany } from "../company/active";
import { and, asc, desc, eq, gt, inArray, isNull, like, lt, lte, notInArray, sql } from "drizzle-orm";
import {
  EmailRuleConditions,
  EMAIL_RULE_RECIPIENT_LABEL,
  OPEN_REASON_LABEL,
  OPEN_REASON_PHRASE,
  STARTER_EMAIL_RULES,
  renderTemplate,
  type EmailRule,
  type EmailRuleInput,
  type EmailRuleRecipient,
  type EmailRuleTestResult,
  type EmailRuleTrigger,
  type OpenReason,
  type PlaceholderValues,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { adminName, loadShiftContext, scribeValues, shiftValues, type ShiftContext } from "./context";
import { deliver, type OutboxKind } from "./outbox";
import { getEmailSettings } from "./settings";
import { getSystemTemplate } from "./templates";
import { openReasons } from "../shift-tools/open-reason";

const DAY = 86_400_000;
const BUCKET_MS = 5 * 60_000;
/** The free Workers plan allows 50 subrequests a run; each email is one or two Gmail calls. */
const MAX_EMAILS_PER_RUN = 15;

const r = schema.emailRules;
type RuleRow = typeof r.$inferSelect;

export interface ShiftChange {
  shiftId: string;
  fromScribeId: string | null;
  toScribeId: string | null;
  via?: "pickup" | null;
  /** Only "shift.opened" was heard (no scribe_changed with it): just the opened trigger. */
  openedOnly?: boolean;
}

export function toRule(row: RuleRow): EmailRule {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    position: row.position,
    trigger: row.trigger,
    daysBefore: row.daysBefore,
    shiftState: row.shiftState,
    conditions: EmailRuleConditions.parse(row.conditions ?? {}),
    templateId: row.templateId ?? "",
    recipients: (row.recipients ?? []) as EmailRuleRecipient[],
    extraEmails: row.extraEmails ?? [],
    delayHours: row.delayHours,
    starterKey: row.starterKey,
    updatedAt: row.updatedAt,
  };
}

/** Adds the starter rules once per org. Rules the old switches had turned off start off. */
export async function ensureStarterRules(env: Bindings, orgId: string): Promise<void> {
  const d = db(env.DB);
  const settings = await d.select().from(schema.emailSettings).where(eq(schema.emailSettings.orgId, orgId)).get();
  if (settings?.rulesSeededAt) return;
  const legacy = await getEmailSettings(env, orgId);
  const existing = new Set((await d.select({ k: r.starterKey }).from(r).where(eq(r.orgId, orgId))).map((x) => x.k));
  let position = 0;
  for (const s of STARTER_EMAIL_RULES) {
    position++;
    if (existing.has(s.key)) continue;
    const tpl = await getSystemTemplate(env, orgId, s.template);
    const was =
      s.key === "pickup_confirmation" || s.key === "posted_shift_taken"
        ? legacy.pickupEmailsOn
        : s.key.startsWith("provider_")
          ? legacy.providerNoticesOn
          : true;
    await d.insert(r).values({ id: newId("erl"), orgId, ...s.rule, enabled: s.rule.enabled && was, templateId: tpl.id, starterKey: s.key, position });
  }
  await d
    .insert(schema.emailSettings)
    .values({ orgId, rulesSeededAt: nowIso() })
    .onConflictDoUpdate({ target: schema.emailSettings.orgId, set: { rulesSeededAt: nowIso() } });
}

export async function listRules(env: Bindings, orgId: string): Promise<EmailRule[]> {
  await ensureStarterRules(env, orgId);
  const rows = await db(env.DB).select().from(r).where(eq(r.orgId, orgId)).orderBy(asc(r.position), asc(r.createdAt));
  return rows.map(toRule);
}

/** Which rule triggers a change sets off. */
export function triggersFor(c: ShiftChange): EmailRuleTrigger[] {
  if (c.openedOnly) return ["shift_opened"];
  if (c.fromScribeId === c.toScribeId) return [];
  const out: EmailRuleTrigger[] = [];
  if (!c.toScribeId) out.push("shift_opened");
  if (c.toScribeId && !c.fromScribeId) out.push("shift_covered");
  if (c.toScribeId) out.push("scribe_added");
  if (c.fromScribeId) out.push("scribe_removed");
  if (c.fromScribeId && c.toScribeId) out.push("scribe_replaced");
  return out;
}

/** Dedupe-key prefixes of emails that told a provider a shift is open. */
const OPEN_EMAIL_PREFIXES = ["rule:shift_opened:", "rule:days_before_open:"];

/** The last open-shift email the provider got for this shift that is newer than any other email to them about it. */
export async function providerOpenEmail(env: Bindings, orgId: string, shiftId: string, providerEmail: string | null): Promise<{ createdAt: string } | null> {
  if (!providerEmail) return null;
  const o = schema.emailOutbox;
  const last = await db(env.DB)
    .select({ key: o.dedupeKey, createdAt: o.createdAt })
    .from(o)
    .where(and(eq(o.orgId, orgId), eq(o.subjectId, shiftId), eq(o.toEmail, providerEmail), like(o.dedupeKey, "rule:%"), notInArray(o.status, ["failed", "dismissed"])))
    .orderBy(desc(o.createdAt), desc(o.id))
    .get();
  return last?.key && OPEN_EMAIL_PREFIXES.some((p) => last.key!.startsWith(p)) ? { createdAt: last.createdAt } : null;
}

interface Facts {
  ctx: ShiftContext;
  reason: OpenReason;
  openEmailAt: string | null;
  now: number;
}

async function loadFacts(env: Bindings, orgId: string, shiftId: string, now: number): Promise<Facts | null> {
  const ctx = await loadShiftContext(env, orgId, shiftId);
  if (!ctx) return null;
  const reason = ((await openReasons(env, orgId, [shiftId]).catch(() => new Map())).get(shiftId) ?? "other") as OpenReason;
  const open = await providerOpenEmail(env, orgId, shiftId, ctx.provider.email);
  return { ctx, reason, openEmailAt: open?.createdAt ?? null, now };
}

/** Why a rule doesn't apply to this shift and change, in words; empty = it applies. */
export function blockedBy(rule: EmailRuleInput, f: Facts, change: Pick<ShiftChange, "via"> | null): string[] {
  const c = rule.conditions;
  const out: string[] = [];
  const { shift, provider } = f.ctx;
  const startsAt = Date.parse(shift.startsAt);
  if (shift.status === "cancelled") out.push("The shift is cancelled.");
  if (shift.draft) out.push("The shift is still a draft.");
  if (startsAt <= f.now) out.push("The shift has already started.");
  if (change && c.changedBy === "pickup" && change.via !== "pickup") out.push("It wasn't a portal pickup.");
  if (change && c.changedBy === "not_pickup" && change.via === "pickup") out.push("It was a portal pickup.");
  if (c.openReasons.length && !c.openReasons.includes(f.reason)) out.push(`The open reason is ${OPEN_REASON_LABEL[f.reason].toLowerCase()}.`);
  if (c.siteIds.length && !c.siteIds.includes(shift.siteId)) out.push("It's at another site.");
  if (c.providerIds.length && !c.providerIds.includes(shift.providerId)) out.push("It's for another provider.");
  if (c.divisionIds.length && !(provider.divisionId && c.divisionIds.includes(provider.divisionId))) out.push("The provider is in another division.");
  if (c.withinDays && startsAt - f.now > c.withinDays * DAY) out.push(`It starts more than ${c.withinDays} days from now.`);
  if (c.beyondDays && startsAt - f.now < c.beyondDays * DAY) out.push(`It starts less than ${c.beyondDays} days from now.`);
  if (c.providerEmailedOpen === "yes" && !f.openEmailAt) out.push("The provider wasn't emailed that it's open.");
  if (c.providerEmailedOpen === "no" && f.openEmailAt) out.push("The provider was already emailed that it's open.");
  if (rule.trigger === "days_before") {
    if (rule.shiftState === "open" && f.ctx.scribe) out.push("The shift has a scribe.");
    if (rule.shiftState === "filled" && !f.ctx.scribe) out.push("The shift has no scribe.");
    // "Still looking": the open email has to be older than the point this rule fires, so nobody gets two in a row.
    const windowStart = startsAt - (rule.daysBefore ?? 0) * DAY;
    if (c.providerEmailedOpen === "yes" && f.openEmailAt && Date.parse(f.openEmailAt) >= windowStart) out.push("The provider was emailed it was open only recently.");
  }
  return out;
}

interface Target {
  email: string;
  name: string | null;
  who: string;
  kind: OutboxKind;
  values: PlaceholderValues;
}

async function resolveTargets(env: Bindings, orgId: string, rule: EmailRuleInput, f: Facts, change: Pick<ShiftChange, "fromScribeId"> | null): Promise<Target[]> {
  const d = db(env.DB);
  const { ctx } = f;
  const base: PlaceholderValues = {
    ...shiftValues(ctx),
    "admin.name": await adminName(env, orgId),
    "open.reason": OPEN_REASON_PHRASE[f.reason],
    ...(ctx.scribe ? { "picked_up_by.name": ctx.scribe.name } : {}),
  };
  const out: Target[] = [];
  const add = (email: string | null | undefined, name: string | null, who: string, kind: OutboxKind, values = base) => {
    const e = email?.trim().toLowerCase();
    if (e && e.includes("@") && !out.some((t) => t.email === e)) out.push({ email: e, name, who, kind, values });
  };
  for (const rec of rule.recipients) {
    const who = EMAIL_RULE_RECIPIENT_LABEL[rec];
    if (rec === "scribe" && ctx.scribe?.active) add(ctx.scribe.personalEmail, ctx.scribe.name, who, "scribe_shift_email");
    if (rec === "old_scribe" && change?.fromScribeId && change.fromScribeId !== ctx.scribe?.id) {
      const was = await d.select().from(schema.scribes).where(and(eq(schema.scribes.id, change.fromScribeId), eq(schema.scribes.orgId, orgId))).get();
      if (was?.active) add(was.personalEmail, was.name, who, "scribe_shift_email", { ...base, ...scribeValues(was) });
    }
    if (rec === "provider") add(ctx.provider.email, ctx.provider.name, who, "provider_notice");
    if (rec === "provider_team") for (const e of ctx.provider.teamEmails ?? []) add(e, null, who, "provider_notice");
    if (rec === "clinic_contacts") {
      const cs = await d
        .select({ name: schema.clinicContacts.name, email: schema.clinicContacts.email })
        .from(schema.clinicContacts)
        .where(and(eq(schema.clinicContacts.orgId, orgId), eq(schema.clinicContacts.siteId, ctx.site.id)));
      for (const c of cs) add(c.email, c.name, who, "rule_email");
    }
    if (rec === "chiefs" && ctx.provider.divisionId) {
      const chiefs = await d
        .select({ name: schema.users.name, email: schema.users.email })
        .from(schema.users)
        .innerJoin(schema.managerDivisions, eq(schema.managerDivisions.userId, schema.users.id))
        .where(and(eq(schema.users.orgId, orgId), eq(schema.managerDivisions.divisionId, ctx.provider.divisionId), eq(schema.users.role, "chief_scribe"), isNull(schema.users.removedAt)));
      for (const c of chiefs) add(c.email, c.name, who, "rule_email");
    }
  }
  for (const e of rule.extraEmails) add(e, null, "Typed address", "rule_email");
  return out;
}

async function loadTemplate(env: Bindings, orgId: string, id: string) {
  return db(env.DB).select().from(schema.emailTemplates).where(and(eq(schema.emailTemplates.id, id), eq(schema.emailTemplates.orgId, orgId))).get();
}

/** Sends one rule for one shift. key makes the email unique per recipient (see dedupe notes below). */
async function sendRule(env: Bindings, orgId: string, rule: EmailRule, f: Facts, change: ShiftChange | null, key: string): Promise<number> {
  if (!rule.templateId) return 0;
  const tpl = await loadTemplate(env, orgId, rule.templateId);
  if (!tpl) return 0;
  let n = 0;
  for (const t of await resolveTargets(env, orgId, rule, f, change)) {
    const res = await deliver(env, {
      orgId,
      kind: t.kind,
      to: t.email,
      toName: t.name,
      subject: renderTemplate(tpl.subject, t.values).text,
      body: renderTemplate(tpl.body, t.values).text,
      templateId: tpl.id,
      subjectId: f.ctx.shift.id,
      dedupeKey: `${key}:${t.email}`,
    });
    if (res.status === "sent" || res.status === "needs_manual") n++;
  }
  return n;
}

/**
 * A shift's scribe changed (or it opened). Runs every matching rule; delayed rules are queued.
 * Dedupe: rule:<trigger>:<rule>:<shift>:<who's on it now>:<5-minute bucket>:<recipient>, so the
 * several events one change raises send each email once.
 */
export async function handleShiftChange(env: Bindings, orgId: string, change: ShiftChange, now = Date.now()): Promise<number> {
  const triggers = triggersFor(change);
  if (!triggers.length) return 0;
  await ensureStarterRules(env, orgId);
  const rules = (await db(env.DB).select().from(r).where(and(eq(r.orgId, orgId), eq(r.enabled, true), inArray(r.trigger, triggers))).orderBy(asc(r.position))).map(toRule);
  if (!rules.length) return 0;
  const f = await loadFacts(env, orgId, change.shiftId, now);
  if (!f) return 0;
  // Only while the change still describes the shift; a later change brings its own event.
  if ((change.toScribeId ?? null) !== (f.ctx.scribe?.id ?? null)) return 0;
  let n = 0;
  for (const rule of rules) {
    if (blockedBy(rule, f, change).length) continue;
    if (rule.delayHours > 0) {
      const due = new Date(Math.ceil((now + rule.delayHours * 3_600_000) / BUCKET_MS) * BUCKET_MS).toISOString();
      await db(env.DB)
        .insert(schema.emailRuleQueue)
        .values({ id: newId("erq"), orgId, ruleId: rule.id, shiftId: change.shiftId, trigger: rule.trigger, fromScribeId: change.fromScribeId, toScribeId: change.toScribeId, via: change.via ?? null, dueAt: due })
        .onConflictDoNothing();
      continue;
    }
    n += await sendRule(env, orgId, rule, f, change, `rule:${rule.trigger}:${rule.id}:${change.shiftId}:${f.ctx.scribe?.id ?? "open"}:${Math.floor(now / BUCKET_MS)}`);
  }
  return n;
}

/** Every 5 minutes: delayed rules that are due, sent only if the shift still has the same scribe. */
export async function runQueuedEmailRules(env: Bindings, now = Date.now()): Promise<number> {
  const d = db(env.DB);
  const q = schema.emailRuleQueue;
  const due = await d.select().from(q).where(and(lte(q.dueAt, new Date(now).toISOString()), inActiveCompany(q.orgId))).orderBy(asc(q.dueAt)).limit(MAX_EMAILS_PER_RUN);
  let n = 0;
  for (const item of due) {
    await d.delete(q).where(eq(q.id, item.id));
    const row = await d.select().from(r).where(and(eq(r.id, item.ruleId), eq(r.orgId, item.orgId))).get();
    if (!row?.enabled) continue;
    const rule = toRule(row);
    const f = await loadFacts(env, item.orgId, item.shiftId, now);
    if (!f || (item.toScribeId ?? null) !== (f.ctx.scribe?.id ?? null)) continue;
    const change: ShiftChange = { shiftId: item.shiftId, fromScribeId: item.fromScribeId, toScribeId: item.toScribeId, via: item.via === "pickup" ? "pickup" : null };
    // The provider-told fact is checked again now: something may have been sent while it waited.
    if (blockedBy(rule, f, change).length) continue;
    n += await sendRule(env, item.orgId, rule, f, change, `rule:${rule.trigger}:${rule.id}:${item.shiftId}:${f.ctx.scribe?.id ?? "open"}:q${item.dueAt}`);
  }
  return n;
}

/** Hourly: days-before rules. Each shift gets each rule once (per start time), from the moment it's within the window. */
export async function runDaysBeforeRules(env: Bindings, now = Date.now()): Promise<number> {
  const d = db(env.DB);
  const s = schema.shifts;
  let budget = MAX_EMAILS_PER_RUN;
  const rules = (await d.select().from(r).where(and(eq(r.enabled, true), eq(r.trigger, "days_before"), inActiveCompany(r.orgId))).orderBy(asc(r.orgId), asc(r.position))).map((row) => ({ orgId: row.orgId, rule: toRule(row) }));
  for (const { orgId, rule } of rules) {
    if (budget <= 0) break;
    const days = rule.daysBefore ?? 0;
    const rows = await d
      .select({ id: s.id, startsAt: s.startsAt })
      .from(s)
      .where(
        and(
          eq(s.orgId, orgId),
          eq(s.draft, false),
          inArray(s.status, rule.shiftState === "open" ? ["open"] : rule.shiftState === "filled" ? ["assigned"] : ["open", "assigned"]),
          gt(s.startsAt, new Date(now).toISOString()),
          lt(s.startsAt, new Date(now + (days + 1) * DAY).toISOString()),
        ),
      )
      .orderBy(asc(s.startsAt))
      .limit(100);
    const token = rule.shiftState === "open" ? "days_before_open" : "days_before";
    for (const row of rows) {
      if (budget <= 0) break;
      if (Date.parse(row.startsAt) - now > days * DAY) continue;
      const key = `rule:${token}:${rule.id}:${row.id}:${row.startsAt}`;
      const done = await d.select({ id: schema.emailOutbox.id }).from(schema.emailOutbox).where(and(eq(schema.emailOutbox.orgId, orgId), sql`substr(${schema.emailOutbox.dedupeKey}, 1, ${key.length + 1}) = ${key + ":"}`)).get();
      if (done) continue;
      const f = await loadFacts(env, orgId, row.id, now);
      if (!f || blockedBy(rule, f, null).length) continue;
      const sent = await sendRule(env, orgId, rule, f, null, key);
      budget -= Math.max(sent, 0);
    }
  }
  return MAX_EMAILS_PER_RUN - budget;
}

/** Test rule: what the rule would do for this shift if its trigger happened now. Sends nothing. */
export async function testRule(env: Bindings, orgId: string, rule: EmailRuleInput, shiftId: string, now = Date.now()): Promise<EmailRuleTestResult | null> {
  const f = await loadFacts(env, orgId, shiftId, now);
  if (!f) return null;
  // Picture the change the trigger names, around the shift as it is.
  const cur = f.ctx.scribe?.id ?? null;
  const change: ShiftChange = { shiftId, fromScribeId: rule.trigger === "scribe_removed" || rule.trigger === "scribe_replaced" ? cur : null, toScribeId: cur, via: rule.conditions.changedBy === "pickup" ? "pickup" : null };
  const blocked = blockedBy(rule, f, rule.trigger === "days_before" ? null : change);
  if (rule.trigger === "days_before" && Date.parse(f.ctx.shift.startsAt) - now > (rule.daysBefore ?? 0) * DAY) blocked.push(`It's more than ${rule.daysBefore ?? 0} days away, so it goes out later.`);
  const tpl = rule.templateId ? await loadTemplate(env, orgId, rule.templateId) : undefined;
  if (!tpl) blocked.push("Choose an email to send.");
  const targets = await resolveTargets(env, orgId, rule, f, change);
  if (!targets.length) blocked.push("Nobody to send it to: check the recipients have an email address.");
  return {
    matches: blocked.length === 0,
    blockedBy: blocked,
    emails: tpl
      ? targets.map((t) => ({ to: t.email, toName: t.name, who: t.who, subject: renderTemplate(tpl.subject, t.values).text, body: renderTemplate(tpl.body, t.values).text }))
      : [],
  };
}

