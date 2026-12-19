/**
 * Round-three onboarding (docs/adr/0042). Steps of New hire in one step (ONB3) and New chief setup
 * (ONB5), each recorded on an onboarding_runs row so a failed one can be retried alone; the
 * first-week checklist (ONB4); the portal invite campaign (SEC2); Confirm my details (TRU1).
 */
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import {
  CHIEF_STARTER_RULES,
  ConfirmDetailsInput,
  INVITE_BATCH,
  NewChiefInput,
  NewHireInput,
  TASK_RULE_STARTERS,
  TaskRuleInput,
  chiefWelcomeEmail,
  detailsDue,
  detailsDueOn,
  firstWeekItems,
  portalInviteEmail,
  starterViews,
  type DetailsStatusRow,
  type FirstWeekItem,
  type FirstWeekView,
  type InviteSendResult,
  type InviteStatusRow,
  type MyDetails,
  type OnboardingRunView,
  type OnboardingStep,
  type OnboardingStepKey,
  type OnboardingStepStatus,
  type ScribeOnboardingView,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { deliver } from "../email/outbox";
import { emitLive } from "../live/hub";
import { createBookingLink } from "../routes/booking";
import { bookTrainingShifts } from "../attendance/training";
import { ownDivisions, ownSiteIds, replaceDivisions } from "../scribe-profiles/service";
import type { Bindings } from "../env";

const { scribes, users, divisions, scribeDivisions, onboardingRuns: runs, firstWeekChecklists: fw } = schema;
type Ctx = { waitUntil(p: Promise<unknown>): void };
type Actor = { userId: string; name: string };
type ScribeRow = typeof scribes.$inferSelect;

const step = (key: OnboardingStepKey, status: OnboardingStepStatus, detail: string | null = null, composeUrl: string | null = null): OnboardingStep => ({
  key,
  status,
  detail,
  composeUrl,
  at: nowIso(),
});

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 300);

/** Runs one step, turning a thrown error into a failed step so the rest still run. */
async function attempt(key: OnboardingStepKey, fn: () => Promise<OnboardingStep>): Promise<OnboardingStep> {
  try {
    return await fn();
  } catch (err) {
    console.error("onboarding step failed", key, errorText(err));
    return step(key, "failed", errorText(err));
  }
}

function emailStep(key: OnboardingStepKey, res: { status: string; composeUrl: string; error: string | null }, to: string): OnboardingStep {
  if (res.status === "sent") return step(key, "done", `Sent to ${to}.`);
  if (res.status === "needs_manual") return step(key, "needs_manual", "Gmail isn't connected, so Roster couldn't send it. Open it in Gmail and press Send.", res.composeUrl);
  return step(key, "failed", res.error ?? "The email didn't go out.", res.composeUrl);
}

export function runView(r: typeof runs.$inferSelect): OnboardingRunView {
  return { id: r.id, kind: r.kind, subjectId: r.subjectId, subjectName: r.subjectName, steps: r.steps as unknown as OnboardingStep[], createdAt: r.createdAt };
}

async function saveRun(env: Bindings, row: typeof runs.$inferInsert) {
  await db(env.DB).insert(runs).values(row);
  await emitLive(env, row.orgId, { entity: "onboarding", id: row.id!, op: "create" }).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Emails

/** The portal invite (SEC2) or, for a new hire, the welcome email with the invite in it (ONB3). */
export async function sendPortalInvite(env: Bindings, orgId: string, s: ScribeRow, actor: Actor, welcome: boolean) {
  const to = s.personalEmail || s.workEmail;
  const { subject, body } = portalInviteEmail(s, env.APP_URL, welcome ? { welcome: true, chiefName: actor.name } : {});
  const res = await deliver(env, { orgId, kind: welcome ? "welcome" : "portal_invite", to, toName: s.name, subject, body, subjectId: s.id, sentBy: actor.userId });
  // Counted when it went out or is ready in Gmail: either way the manager has sent (or is sending) it.
  if (res.status === "sent" || res.status === "needs_manual") {
    await db(env.DB)
      .update(scribes)
      .set({ portalInvitedAt: nowIso(), portalInviteCount: (s.portalInviteCount ?? 0) + 1 })
      .where(eq(scribes.id, s.id));
  }
  return { ...res, to };
}

// ---------------------------------------------------------------------------
// ONB3 New hire in one step

type NewHire = ReturnType<typeof NewHireInput.parse>;

async function newHireStep(env: Bindings, ctx: Ctx, orgId: string, actor: Actor, key: OnboardingStepKey, s: ScribeRow, input: NewHire): Promise<OnboardingStep> {
  const d = db(env.DB);
  switch (key) {
    case "divisions": {
      if (!input.divisionIds.length) return step(key, "skipped", "No Division picked. Senior roles manage this scribe until one is set.");
      if (!(await ownDivisions(d, orgId, input.divisionIds))) return step(key, "failed", "That Division no longer exists.");
      await replaceDivisions(d, s.id, input.divisionIds);
      const names = await d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(inArray(divisions.id, input.divisionIds));
      const home = names.find((n) => n.id === input.divisionIds[0])?.name;
      return step(key, "done", `Home Division: ${home ?? "set"}.`);
    }
    case "training_sites": {
      if (!input.trainingSiteIds.length) return step(key, "skipped", "No sites picked.");
      const ids = await ownSiteIds(d, orgId, input.trainingSiteIds);
      const have = new Set((await d.select({ id: schema.siteTrainings.siteId }).from(schema.siteTrainings).where(eq(schema.siteTrainings.scribeId, s.id))).map((r) => r.id));
      const add = ids.filter((id) => !have.has(id));
      if (add.length) await d.insert(schema.siteTrainings).values(add.map((siteId) => ({ scribeId: s.id, siteId, trainedOn: null })));
      return step(key, "done", `${ids.length} site${ids.length === 1 ? "" : "s"} to train at.`);
    }
    case "training_shifts": {
      if (!input.trainerScribeId || !input.trainerShiftIds.length) return step(key, "skipped", "No trainer shifts picked. Book them later on the Training page.");
      const res = await bookTrainingShifts(env, ctx, orgId, actor.userId, { traineeScribeId: s.id, trainerScribeId: input.trainerScribeId, trainerShiftIds: input.trainerShiftIds, kind: "shadow" });
      if (res === "not_found") return step(key, "failed", "Those trainer shifts are no longer on the schedule. Pick others on the Training page.");
      // In Training until the day after the last Training Shift, unless the form set a first solo day.
      const fresh = await d.select({ soloFrom: scribes.soloFrom }).from(scribes).where(eq(scribes.id, s.id)).get();
      if (!fresh?.soloFrom) {
        const last = await d.select({ endsAt: schema.shifts.endsAt }).from(schema.shifts).where(inArray(schema.shifts.id, res.created)).orderBy(desc(schema.shifts.endsAt)).get();
        if (last) {
          const solo = new Date(Date.parse(last.endsAt) + 86_400_000).toISOString().slice(0, 10);
          await d.update(scribes).set({ soloFrom: solo }).where(eq(scribes.id, s.id));
        }
      }
      return step(key, "done", `${res.created.length} training shift${res.created.length === 1 ? "" : "s"} booked.`);
    }
    case "booking_link": {
      if (!input.sendBookingLink) return step(key, "skipped", "Not sent. Send one later from Meetings.");
      const res = await createBookingLink(env, orgId, s, actor, true);
      if (res.email.status === "sent") return step(key, "done", `Sent to ${s.personalEmail}.`);
      if (res.email.status === "needs_manual") return step(key, "needs_manual", "Gmail isn't connected. Open the email in Gmail and press Send.", res.email.composeUrl);
      return step(key, "failed", res.email.error ?? "The link email didn't go out.", res.email.composeUrl);
    }
    case "invite": {
      if (!input.sendInvite) return step(key, "skipped", "Not sent. Invite them later from People > Invites.");
      const res = await sendPortalInvite(env, orgId, s, actor, true);
      return emailStep(key, res, res.to);
    }
    case "checklist": {
      await d.insert(fw).values({ scribeId: s.id, orgId }).onConflictDoNothing();
      return step(key, "done", "Shows in their portal until every item is ticked.");
    }
    default:
      return step(key, "skipped");
  }
}

export async function runNewHire(env: Bindings, ctx: Ctx, orgId: string, actor: Actor, raw: unknown): Promise<OnboardingRunView | { error: string; message: string }> {
  const input = NewHireInput.parse(raw);
  const d = db(env.DB);
  const taken = await d.select({ id: scribes.id }).from(scribes).where(eq(scribes.workEmail, input.workEmail)).get();
  if (taken) return { error: "duplicate_work_email", message: "A scribe already signs in with that work email." };
  const manager = await d.select({ id: users.id }).from(users).where(eq(users.email, input.workEmail)).get();
  if (manager) return { error: "duplicate_work_email", message: "A manager already signs in with that email." };
  const id = newId("scr");
  await d.insert(scribes).values({
    id,
    orgId,
    name: input.name,
    workEmail: input.workEmail,
    personalEmail: input.personalEmail ?? null,
    phone: input.phone ?? null,
    startDate: input.startDate ?? null,
    soloFrom: input.soloFrom ?? null,
    onboardingStage: "training",
    onboardingStageAt: nowIso(),
  });
  ctx.waitUntil(emitLive(env, orgId, { entity: "scribe", id, op: "create" }));
  const s = (await d.select().from(scribes).where(eq(scribes.id, id)).get())!;
  const steps: OnboardingStep[] = [step("scribe", "done", `${input.name} is in the directory.`)];
  for (const key of ["divisions", "training_sites", "training_shifts", "booking_link", "invite", "checklist"] as const) {
    steps.push(await attempt(key, () => newHireStep(env, ctx, orgId, actor, key, s, input)));
  }
  const row = { id: newId("onb"), orgId, kind: "new_hire" as const, subjectId: id, subjectName: input.name, input: input as unknown as Record<string, unknown>, steps: steps as unknown as Record<string, unknown>[], createdBy: actor.userId };
  await saveRun(env, row);
  return runView({ ...row, createdAt: nowIso(), updatedAt: null, createdBy: actor.userId });
}

// ---------------------------------------------------------------------------
// ONB5 New chief setup

type NewChief = ReturnType<typeof NewChiefInput.parse>;

async function newChiefStep(env: Bindings, orgId: string, actor: Actor, key: OnboardingStepKey, userId: string, input: NewChief): Promise<OnboardingStep> {
  const d = db(env.DB);
  switch (key) {
    case "scribe_link": {
      if (!input.scribeId) return step(key, "skipped", "They weren't a scribe here.");
      const s = await d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(and(eq(scribes.id, input.scribeId), eq(scribes.orgId, orgId))).get();
      if (!s) return step(key, "failed", "That scribe record wasn't found.");
      await d.update(users).set({ scribeRecordId: s.id }).where(eq(users.id, userId));
      return step(key, "done", `Linked to ${s.name}'s scribe record, which stays active.`);
    }
    case "saved_views": {
      if (!input.starterViews) return step(key, "skipped");
      const siteRows = await d
        .selectDistinct({ id: schema.sites.id, name: schema.sites.name })
        .from(schema.providerSites)
        .innerJoin(schema.providers, eq(schema.providers.id, schema.providerSites.providerId))
        .innerJoin(schema.sites, eq(schema.sites.id, schema.providerSites.siteId))
        .where(and(eq(schema.providers.orgId, orgId), inArray(schema.providers.divisionId, input.divisionIds)));
      const have = new Set((await d.select({ name: schema.savedViews.name }).from(schema.savedViews).where(eq(schema.savedViews.userId, userId))).map((r) => r.name));
      const add = starterViews(siteRows).filter((v) => !have.has(v.name));
      if (add.length) await d.insert(schema.savedViews).values(add.map((v) => ({ id: newId("view"), orgId, userId, name: v.name, params: v.params })));
      return step(key, "done", `${add.length} saved view${add.length === 1 ? "" : "s"} on their Calendar.`);
    }
    case "task_rules": {
      if (!input.starterRules) return step(key, "skipped");
      const t = schema.taskRules;
      const have = new Set((await d.select({ name: t.name }).from(t).where(and(eq(t.orgId, orgId), eq(t.ownerUserId, userId)))).map((r) => r.name));
      const starters = TASK_RULE_STARTERS.filter((s) => (CHIEF_STARTER_RULES as readonly string[]).includes(s.id)).map((s) => TaskRuleInput.parse(s.input));
      const add = starters.filter((r) => !have.has(r.name));
      if (add.length)
        await d
          .insert(t)
          .values(add.map((r, i) => ({ id: newId("trl"), orgId, ownerUserId: userId, name: r.name, trigger: r.trigger, conditions: r.conditions, task: r.task, enabled: r.enabled, position: have.size + i })));
      return step(key, "done", `${add.length} Task rule${add.length === 1 ? "" : "s"}: call-outs, time off requests, scribes out sick.`);
    }
    case "welcome": {
      if (!input.sendWelcome) return step(key, "skipped");
      const names = (await d.select({ name: divisions.name }).from(divisions).where(and(eq(divisions.orgId, orgId), inArray(divisions.id, input.divisionIds))).orderBy(asc(divisions.name))).map(
        (r) => r.name,
      );
      const { subject, body } = chiefWelcomeEmail(input, env.APP_URL, names, actor.name);
      const res = await deliver(env, { orgId, kind: "welcome", to: input.email, toName: input.name, subject, body, subjectId: userId, sentBy: actor.userId });
      return emailStep(key, res, input.email);
    }
    default:
      return step(key, "skipped");
  }
}

export async function runNewChief(env: Bindings, orgId: string, actor: Actor, userId: string, input: NewChief): Promise<OnboardingRunView> {
  const steps: OnboardingStep[] = [step("account", "done", `${input.email} can sign in as a Chief Scribe.`)];
  for (const key of ["scribe_link", "saved_views", "task_rules", "welcome"] as const) {
    steps.push(await attempt(key, () => newChiefStep(env, orgId, actor, key, userId, input)));
  }
  const row = { id: newId("onb"), orgId, kind: "new_chief" as const, subjectId: userId, subjectName: input.name, input: input as unknown as Record<string, unknown>, steps: steps as unknown as Record<string, unknown>[], createdBy: actor.userId };
  await saveRun(env, row);
  return runView({ ...row, createdAt: nowIso(), updatedAt: null, createdBy: actor.userId });
}

/** Runs one step of a run again and saves the new outcome. */
export async function retryStep(env: Bindings, ctx: Ctx, orgId: string, actor: Actor, runId: string, key: OnboardingStepKey): Promise<OnboardingRunView | null> {
  const d = db(env.DB);
  const r = await d.select().from(runs).where(and(eq(runs.id, runId), eq(runs.orgId, orgId))).get();
  if (!r) return null;
  let next: OnboardingStep;
  if (r.kind === "new_hire") {
    const s = await d.select().from(scribes).where(and(eq(scribes.id, r.subjectId), eq(scribes.orgId, orgId))).get();
    if (!s) return null;
    // Retry always tries again, even if the form had left the step off.
    const input = { ...NewHireInput.parse(r.input), sendBookingLink: true, sendInvite: true };
    next = await attempt(key, () => newHireStep(env, ctx, orgId, actor, key, s, input));
  } else {
    const input = { ...NewChiefInput.parse(r.input), starterViews: true, starterRules: true, sendWelcome: true };
    next = await attempt(key, () => newChiefStep(env, orgId, actor, key, r.subjectId, input));
  }
  const steps = (r.steps as unknown as OnboardingStep[]).map((s) => (s.key === key ? next : s));
  await d
    .update(runs)
    .set({ steps: steps as unknown as Record<string, unknown>[], updatedAt: nowIso() })
    .where(eq(runs.id, r.id));
  ctx.waitUntil(emitLive(env, orgId, { entity: "onboarding", id: r.id, op: "update" }));
  return runView({ ...r, steps: steps as unknown as Record<string, unknown>[] });
}

export async function recentRuns(d: DB, orgId: string, kind?: "new_hire" | "new_chief", visible: "all" | Set<string> = "all"): Promise<OnboardingRunView[]> {
  const rows = await d
    .select()
    .from(runs)
    .where(kind ? and(eq(runs.orgId, orgId), eq(runs.kind, kind)) : eq(runs.orgId, orgId))
    .orderBy(desc(runs.createdAt))
    .limit(20);
  return rows.filter((r) => r.kind !== "new_hire" || visible === "all" || visible.has(r.subjectId)).map(runView);
}

// ---------------------------------------------------------------------------
// ONB4 First-week checklist

async function pushUsers(d: DB, userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const rows = await d.selectDistinct({ id: schema.pushSubscriptions.userId }).from(schema.pushSubscriptions).where(inArray(schema.pushSubscriptions.userId, userIds));
  return new Set(rows.map((r) => r.id));
}

export async function firstWeekView(d: DB, orgId: string, scribeId: string): Promise<FirstWeekView | null> {
  const row = await d.select().from(fw).where(and(eq(fw.scribeId, scribeId), eq(fw.orgId, orgId))).get();
  if (!row) return null;
  const s = await d.select().from(scribes).where(eq(scribes.id, scribeId)).get();
  if (!s) return null;
  const [push, meeting] = await Promise.all([
    pushUsers(d, s.userId ? [s.userId] : []),
    d
      .select({ id: schema.introMeetings.id })
      .from(schema.introMeetings)
      .where(and(eq(schema.introMeetings.orgId, orgId), eq(schema.introMeetings.scribeId, scribeId), inArray(schema.introMeetings.status, ["booked", "done"])))
      .get(),
  ]);
  const items = firstWeekItems(row.ticks ?? {}, { installed: !!s.appInstalledAt, pushOn: push.size > 0, hasPhone: !!s.phone, metChief: !!meeting });
  const done = items.filter((i) => i.done).length;
  let completedAt = row.completedAt;
  if (!completedAt && done === items.length) {
    completedAt = nowIso();
    await d.update(fw).set({ completedAt }).where(eq(fw.scribeId, scribeId));
  }
  return { scribeId, startedAt: row.startedAt, completedAt, done, total: items.length, items };
}

export async function tickFirstWeek(d: DB, orgId: string, scribeId: string, item: FirstWeekItem, done: boolean): Promise<boolean> {
  const row = await d.select().from(fw).where(and(eq(fw.scribeId, scribeId), eq(fw.orgId, orgId))).get();
  if (!row) return false;
  const ticks = { ...(row.ticks ?? {}) };
  if (done) ticks[item] ??= nowIso();
  else delete ticks[item];
  await d
    .update(fw)
    .set({ ticks, ...(done ? {} : { completedAt: null }) })
    .where(eq(fw.scribeId, scribeId));
  return true;
}

export async function startFirstWeek(d: DB, orgId: string, scribeId: string): Promise<void> {
  await d.insert(fw).values({ scribeId, orgId }).onConflictDoUpdate({ target: fw.scribeId, set: { ticks: {}, completedAt: null, startedAt: nowIso() } });
}

// ---------------------------------------------------------------------------
// SEC2 Portal invite campaign

async function divisionNamesBy(d: DB, scribeIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!scribeIds.length) return out;
  const rows = await d
    .select({ scribeId: scribeDivisions.scribeId, name: divisions.name })
    .from(scribeDivisions)
    .innerJoin(divisions, eq(divisions.id, scribeDivisions.divisionId))
    .where(inArray(scribeDivisions.scribeId, scribeIds))
    .orderBy(asc(divisions.name));
  for (const r of rows) out.set(r.scribeId, [...(out.get(r.scribeId) ?? []), r.name]);
  return out;
}

async function scopedScribes(d: DB, orgId: string, visible: "all" | Set<string>, divisionId?: string): Promise<ScribeRow[]> {
  let rows = await d.select().from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))).orderBy(asc(scribes.name));
  if (visible !== "all") rows = rows.filter((r) => visible.has(r.id));
  if (divisionId) {
    const inDiv = new Set((await d.select({ id: scribeDivisions.scribeId }).from(scribeDivisions).where(eq(scribeDivisions.divisionId, divisionId))).map((r) => r.id));
    rows = rows.filter((r) => inDiv.has(r.id));
  }
  return rows;
}

export async function inviteRows(d: DB, orgId: string, visible: "all" | Set<string>, divisionId?: string): Promise<InviteStatusRow[]> {
  const rows = await scopedScribes(d, orgId, visible, divisionId);
  const [names, push] = await Promise.all([divisionNamesBy(d, rows.map((r) => r.id)), pushUsers(d, rows.flatMap((r) => (r.userId ? [r.userId] : [])))]);
  return rows.map((r) => ({
    scribeId: r.id,
    name: r.name,
    workEmail: r.workEmail,
    divisionNames: names.get(r.id) ?? [],
    invitedAt: r.portalInvitedAt,
    inviteCount: r.portalInviteCount ?? 0,
    signedIn: !!r.userId,
    installed: !!r.appInstalledAt,
    pushOn: !!r.userId && push.has(r.userId),
  }));
}

/** Sends portal invites to Scribes who haven't signed in yet, at most INVITE_BATCH per call. */
export async function sendInvites(
  env: Bindings,
  orgId: string,
  actor: Actor,
  visible: "all" | Set<string>,
  input: { scribeIds?: string[]; divisionId?: string; onlyNotInvited: boolean },
): Promise<InviteSendResult & { remaining: number }> {
  const d = db(env.DB);
  let rows = (await scopedScribes(d, orgId, visible, input.divisionId)).filter((r) => !r.userId);
  if (input.scribeIds) {
    const ids = new Set(input.scribeIds);
    rows = rows.filter((r) => ids.has(r.id));
  } else if (input.onlyNotInvited) rows = rows.filter((r) => !r.portalInvitedAt);
  const batch = rows.slice(0, INVITE_BATCH);
  const out: InviteSendResult & { remaining: number } = { sent: 0, manual: [], failed: 0, remaining: rows.length - batch.length };
  for (const s of batch) {
    try {
      const res = await sendPortalInvite(env, orgId, s, actor, false);
      if (res.status === "sent") out.sent++;
      else if (res.status === "needs_manual") out.manual.push({ scribeId: s.id, name: s.name, composeUrl: res.composeUrl });
      else out.failed++;
    } catch (err) {
      console.error("invite failed", errorText(err));
      out.failed++;
    }
  }
  if (batch.length) await emitLive(env, orgId, { entity: "scribe", id: batch[0]!.id, op: "update" }).catch(() => undefined);
  return out;
}

// ---------------------------------------------------------------------------
// TRU1 Confirm my details

export function myDetails(s: ScribeRow, now = new Date()): MyDetails {
  return {
    phone: s.phone,
    personalEmail: s.personalEmail,
    emergencyContactName: s.emergencyContactName,
    emergencyContactPhone: s.emergencyContactPhone,
    confirmedAt: s.detailsConfirmedAt,
    due: detailsDue(s.detailsConfirmedAt, now),
  };
}

/** Saves what changed (the Scribe edits these directly, like the portal profile) and records the confirmation. */
export async function confirmDetails(d: DB, orgId: string, scribeId: string, raw: unknown): Promise<ScribeRow | null> {
  const input = ConfirmDetailsInput.parse(raw);
  const set: Partial<typeof scribes.$inferInsert> = { detailsConfirmedAt: nowIso() };
  if (input.phone !== undefined) set.phone = input.phone || null;
  if (input.personalEmail !== undefined) set.personalEmail = input.personalEmail || null;
  if (input.emergencyContactName !== undefined) set.emergencyContactName = input.emergencyContactName || null;
  if (input.emergencyContactPhone !== undefined) set.emergencyContactPhone = input.emergencyContactPhone || null;
  await d.update(scribes).set(set).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId)));
  return (await d.select().from(scribes).where(eq(scribes.id, scribeId)).get()) ?? null;
}

export async function detailsRows(d: DB, orgId: string, visible: "all" | Set<string>, divisionId?: string, now = new Date()): Promise<DetailsStatusRow[]> {
  // Only Scribes who use the portal can confirm.
  const rows = (await scopedScribes(d, orgId, visible, divisionId)).filter((r) => r.userId);
  const names = await divisionNamesBy(d, rows.map((r) => r.id));
  return rows
    .map((r) => ({
      scribeId: r.id,
      name: r.name,
      divisionNames: names.get(r.id) ?? [],
      confirmedAt: r.detailsConfirmedAt,
      dueOn: detailsDueOn(r.detailsConfirmedAt),
      overdue: detailsDue(r.detailsConfirmedAt, now),
      hasEmergencyContact: !!(r.emergencyContactName && r.emergencyContactPhone),
    }))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.confirmedAt ?? "").localeCompare(b.confirmedAt ?? "") || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// The profile panel

export async function scribeOnboarding(d: DB, orgId: string, scribeId: string, now = new Date()): Promise<ScribeOnboardingView | null> {
  const s = await d.select().from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId))).get();
  if (!s) return null;
  const [firstWeek, invite, manager] = await Promise.all([
    firstWeekView(d, orgId, scribeId),
    inviteRows(d, orgId, new Set([scribeId])),
    d
      .select({ userId: users.id, name: users.name, role: users.role })
      .from(users)
      .where(and(eq(users.orgId, orgId), eq(users.scribeRecordId, scribeId), or(isNull(users.removedAt), eq(users.removedAt, ""))))
      .get(),
  ]);
  return {
    firstWeek,
    invite: invite[0] ?? null,
    details: {
      confirmedAt: s.detailsConfirmedAt,
      dueOn: detailsDueOn(s.detailsConfirmedAt),
      overdue: !!s.userId && detailsDue(s.detailsConfirmedAt, now),
      emergencyContactName: s.emergencyContactName,
      emergencyContactPhone: s.emergencyContactPhone,
    },
    managerAccount: manager ?? null,
  };
}
