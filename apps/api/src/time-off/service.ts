/**
 * Time Off Requests (docs/adr/0012). A Scribe asks for days off from the portal; the request
 * takes every Shift they hold on those days (by each Site's local date).
 *
 * - Advance (start at least 2 months out): approved at once. The Shifts become Open Shifts and
 *   the Chief Scribe of each Provider's Division is the Coverage Owner who finds a Scribe.
 * - Short Notice: the Scribe keeps the Shifts, Posted for pickup with their notes and any
 *   Personal Incentive. Any eligible Scribe takes one straight away (no manager approval);
 *   the request is approved once nobody needs to cover anything more.
 */
import { and, asc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  blackoutFor,
  checkTimeOff,
  DEFAULT_LEAVE_STEPS,
  partialOverlap,
  timeOffKind,
  zonedTimeToUtc,
  type ShiftDetails,
  type TimeOffImpact,
  type TimeOffKind,
  type TimeOffInput,
  type TimeOffProblem,
  type TimeOffView,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { addDays, dateIn} from "../assistant/util";
import { notify, SENIOR_MANAGERS } from "../notifications/notify";
import { approvalActions } from "../notifications/actions";
import { shiftLabel } from "../activity/record";
import { emitLive } from "../live/hub";
import type { Bindings } from "../env";
import { getTimeOffRules } from "../portal/rules";
import { coverageFor } from "./impact";
import { published } from "../shifts/published";
import { splitShift } from "../shifts/split";
import { orgZone } from "../org-zone";

const { shifts, providers, sites, scribes, users, timeOffRequests: tor } = schema;

/** Columns for ShiftDetails; pass the row through shiftDetails() to fold them. */
export const detailColumns = {
  shiftLanguage: shifts.language,
  providerLanguage: providers.language,
  shiftGender: shifts.genderPreference,
  providerGender: providers.genderPreference,
  personalIncentiveCents: shifts.personalIncentiveCents,
  postNote: shifts.postNote,
  timeOffRequestId: shifts.timeOffRequestId,
};
type DetailRow = {
  shiftLanguage: string | null;
  providerLanguage: string | null;
  shiftGender: "female" | "male" | null;
  providerGender: "female" | "male" | null;
  personalIncentiveCents: number | null;
  postNote: string | null;
  timeOffRequestId: string | null;
};

/** Folds the detail columns into ShiftDetails: the Shift's own preference wins over the Provider's. */
export function shiftDetails<T extends DetailRow>(row: T): Omit<T, keyof DetailRow> & ShiftDetails {
  const { shiftLanguage, providerLanguage, shiftGender, providerGender, personalIncentiveCents, postNote, timeOffRequestId, ...rest } = row;
  return {
    ...rest,
    language: shiftLanguage ?? providerLanguage ?? null,
    genderPreference: shiftGender ?? providerGender ?? null,
    personalIncentiveCents,
    postNote,
    forTimeOff: !!timeOffRequestId,
  };
}

/** The Scribe's assigned Shifts whose Site-local date falls in [startDate, endDate] and haven't ended. */
export async function shiftsInRange(d: DB, orgId: string, scribeId: string, startDate: string, endDate: string) {
  const zone = await orgZone(d, orgId);
  const rows = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, providerId: shifts.providerId, tz: sites.timezone })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.scribeId, scribeId),
        eq(shifts.status, "assigned"),
        // Drafts aren't the Scribe's yet (docs/adr/0013): the manager edits them directly.
        published(),
        // Padded a day either side; the exact local date is checked below.
        gte(shifts.startsAt, `${addDays(startDate, -1)}T00:00:00`),
        lt(shifts.startsAt, `${addDays(endDate, 2)}T00:00:00`),
      ),
    )
    .orderBy(asc(shifts.startsAt));
  const now = Date.now();
  return rows.filter((r) => {
    const day = dateIn(new Date(r.startsAt), r.tz || zone);
    return day >= startDate && day <= endDate && Date.parse(r.endsAt) > now;
  });
}

type Held = Awaited<ReturnType<typeof shiftsInRange>>[number];

/** The Site-local window of a partial-day request (OFF2) on a Shift's day. */
function windowFor(h: Held, opts: { startTime?: string | null; endTime?: string | null }) {
  const tz = h.tz;
  const day = dateIn(new Date(h.startsAt), tz);
  return { startsAt: zonedTimeToUtc(day, opts.startTime!, tz), endsAt: zonedTimeToUtc(day, opts.endTime!, tz) };
}

/** For a partial day (OFF2): only the Shifts that overlap the hours asked for. */
export function partialHeld<T extends Held>(held: T[], opts: { startTime?: string | null; endTime?: string | null }): T[] {
  if (!opts.startTime || !opts.endTime) return held;
  return held.filter((h) => partialOverlap(h, windowFor(h, opts)));
}

/**
 * Partial day (OFF2): splits each Shift that only partly overlaps the hours asked for, so the
 * request takes just the overlapping piece (the shared split helper, shifts/split.ts). Returns
 * the ids the request takes, keyed by the original Shift id.
 */
async function takeParts(d: DB, orgId: string, held: Held[], opts: { startTime?: string | null; endTime?: string | null }): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const h of held) {
    if (!opts.startTime || !opts.endTime) {
      out.set(h.id, h.id);
      continue;
    }
    const part = partialOverlap(h, windowFor(h, opts));
    if (!part) continue;
    if (part.whole) {
      out.set(h.id, h.id);
      continue;
    }
    const res = await splitShift(d, orgId, h.id, part);
    // A sliver too short to split: the request takes the whole Shift rather than leave 10 minutes.
    out.set(h.id, res.ok ? res.part : h.id);
  }
  return out;
}

/** The Chief Scribe of the Provider's Division; null means the senior roles cover it. */
async function chiefFor(d: DB, orgId: string, providerId: string): Promise<string | null> {
  const row = await d
    .select({ id: users.id })
    .from(providers)
    .innerJoin(schema.managerDivisions, eq(schema.managerDivisions.divisionId, providers.divisionId))
    .innerJoin(users, eq(users.id, schema.managerDivisions.userId))
    .where(and(eq(providers.id, providerId), eq(providers.orgId, orgId), eq(users.role, "chief_scribe"), isNull(users.removedAt)))
    .orderBy(asc(users.name))
    .get();
  return row?.id ?? null;
}

export type BlackoutHit = { label: string; startDate: string; endDate: string };
export type CreateResult =
  | { ok: true; id: string; notice: TimeOffKind; status: "approved" | "finding_coverage"; shiftIds: string[] }
  | { ok: false; error: TimeOffProblem | "overlaps_time_off" | "unknown_shift" | "blackout"; blackout?: BlackoutHit };

/** Blackout Dates (OFF3) that block a planned request touching these Providers' Divisions. */
async function blackoutHit(d: DB, orgId: string, startDate: string, endDate: string, providerIds: string[]): Promise<BlackoutHit | null> {
  const rows = await d
    .select({ startDate: schema.blackoutDates.startDate, endDate: schema.blackoutDates.endDate, label: schema.blackoutDates.label, divisionId: schema.blackoutDates.divisionId })
    .from(schema.blackoutDates)
    .where(and(eq(schema.blackoutDates.orgId, orgId), sql`${schema.blackoutDates.startDate} <= ${endDate} and ${schema.blackoutDates.endDate} >= ${startDate}`));
  if (!rows.length) return null;
  const divs = providerIds.length
    ? (await d.select({ divisionId: providers.divisionId }).from(providers).where(and(eq(providers.orgId, orgId), inArray(providers.id, providerIds)))).map((r) => r.divisionId)
    : [];
  const hit = blackoutFor(rows, startDate, endDate, divs);
  return hit ? { label: hit.label, startDate: hit.startDate, endDate: hit.endDate } : null;
}

/**
 * What a request for these days would do (OFF1), before the Scribe sends it: its kind, any
 * problem (e.g. a blackout), the Shifts it takes and who could cover each.
 */
export async function previewTimeOff(
  env: Bindings,
  orgId: string,
  scribeId: string,
  startDate: string,
  endDate: string,
  opts: { startTime?: string | null; endTime?: string | null; leave?: boolean } = {},
): Promise<TimeOffImpact> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const today = dateIn(new Date(), zone);
  const rules = await getTimeOffRules(d, orgId);
  const kind = opts.leave ? "leave" : timeOffKind(startDate, today, rules);
  const problem = checkTimeOff({ startDate, endDate, ...opts }, today);
  if (problem) return { kind, problem, blackout: null, shifts: [], uncoverable: 0 };
  const held = partialHeld(await shiftsInRange(d, orgId, scribeId, startDate, endDate), opts);
  if (opts.leave) {
    const shifts = await coverageFor(d, orgId, held.slice(0, 60).map((h) => h.id), scribeId);
    return { kind, problem: null, blackout: null, shifts, uncoverable: 0 };
  }
  const blackout = kind === "call_out" ? null : await blackoutHit(d, orgId, startDate, endDate, [...new Set(held.map((h) => h.providerId))]);
  const shifts = await coverageFor(d, orgId, held.map((h) => h.id), scribeId);
  return { kind, problem: blackout ? "blackout" : null, blackout, shifts, uncoverable: shifts.filter((s) => !s.coveredBy && !s.candidates).length };
}

export interface Actor {
  orgId: string;
  userId: string;
  name: string;
}

/** Creates a Time Off Request and applies it to the Scribe's Shifts. */
export async function createTimeOff(
  env: Bindings,
  waitUntil: (p: Promise<unknown>) => void,
  actor: Actor,
  scribeId: string,
  input: TimeOffInput,
): Promise<CreateResult & { opened?: string[] }> {
  const d = db(env.DB);
  const zone = await orgZone(d, actor.orgId);
  const { orgId } = actor;
  const today = dateIn(new Date(), zone);
  const problem = checkTimeOff(input, today);
  if (problem) return { ok: false, error: problem };

  const overlap = await d
    .select({ id: tor.id })
    .from(tor)
    .where(
      and(
        eq(tor.orgId, orgId),
        eq(tor.scribeId, scribeId),
        or(eq(tor.status, "finding_coverage"), eq(tor.status, "approved")),
        sql`${tor.startDate} <= ${input.endDate} and ${tor.endDate} >= ${input.startDate}`,
      ),
    )
    .get();
  if (overlap) return { ok: false, error: "overlaps_time_off" };

  if (input.leave) return { ok: false, error: "not_a_leave" };
  const allHeld = await shiftsInRange(d, orgId, scribeId, input.startDate, input.endDate);
  const held = partialHeld(allHeld, input);
  const details = new Map(input.shifts.map((s) => [s.shiftId, s]));
  if ([...details.keys()].some((id) => !allHeld.some((h) => h.id === id))) return { ok: false, error: "unknown_shift" };

  const rules = await getTimeOffRules(d, orgId);
  const notice = timeOffKind(input.startDate, today, rules);
  // Blackout Dates stop planned requests; a Call-out (someone is sick today) is never refused.
  if (notice !== "call_out") {
    const blackout = await blackoutHit(d, orgId, input.startDate, input.endDate, [...new Set(held.map((h) => h.providerId))]);
    if (blackout) return { ok: false, error: "blackout", blackout };
  }
  // Advance is approved at once; so is a request with no Shifts to cover.
  const status = notice === "advance" || !held.length ? "approved" : "finding_coverage";
  const id = newId("tor");
  const now = nowIso();
  await d.insert(tor).values({
    id,
    orgId,
    scribeId,
    startDate: input.startDate,
    endDate: input.endDate,
    notice,
    status,
    reason: input.reason || null,
    startTime: input.startTime ?? null,
    endTime: input.endTime ?? null,
    reasonCategory: input.reasonCategory ?? null,
    decidedAt: status === "approved" ? now : null,
  });

  // Partial day (OFF2): only the overlapping piece of each Shift is taken.
  const parts = await takeParts(d, orgId, held, input);
  const taken: string[] = [];
  for (const orig of held) {
    const partId = parts.get(orig.id);
    if (!partId) continue;
    const s = { ...orig, id: partId };
    if (notice === "advance") {
      const owner = await chiefFor(d, orgId, s.providerId);
      const res = await d
        .update(shifts)
        .set({ scribeId: null, status: "open", openedAt: now, filledAt: null, postedAt: null, timeOffRequestId: id, coverageOwnerUserId: owner })
        .where(and(eq(shifts.id, s.id), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned")))
        .returning({ id: shifts.id });
      if (res[0]) taken.push(s.id);
    } else {
      const det = details.get(orig.id);
      // A Call-out: the Chief Scribe helps cover from the start (OFF2).
      const owner = notice === "call_out" ? await chiefFor(d, orgId, s.providerId) : null;
      const res = await d
        .update(shifts)
        .set({
          postedAt: now,
          timeOffRequestId: id,
          personalIncentiveCents: det?.personalIncentiveCents ?? null,
          postNote: det?.note || null,
          coverageOwnerUserId: owner,
          ...(det?.precharted !== undefined ? { precharted: det.precharted } : {}),
        })
        .where(and(eq(shifts.id, s.id), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned")))
        .returning({ id: shifts.id });
      if (res[0]) taken.push(s.id);
    }
  }

  waitUntil(emitLive(env, orgId, { entity: "time_off", id, op: "create" }));
  for (const shiftId of taken) waitUntil(emitLive(env, orgId, { entity: "shift", id: shiftId, op: "update" }));

  // Every request goes to the Chief Scribe of each affected Provider (and the senior roles).
  const hours = input.startTime && input.endTime ? ` ${input.startTime}-${input.endTime}` : "";
  const range = (input.startDate === input.endDate ? input.startDate : `${input.startDate} to ${input.endDate}`) + hours;
  const title =
    notice === "advance"
      ? `${actor.name} has time off ${range}: find coverage`
      : notice === "call_out"
        ? `Call-out: ${actor.name} is out ${range}. Help find coverage`
        : `${actor.name} asked for time off ${range} and is finding coverage`;
  waitUntil(
    (async () => {
      for (const shiftId of taken) {
        const label = ((await shiftLabel(d, orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
        await notify(env, {
          orgId,
          to: { managersOfShift: shiftId },
          kind: notice === "advance" ? "coverage_needed" : notice === "call_out" ? "call_out" : "time_off_requested",
          title,
          body: `${taken.length} shift${taken.length === 1 ? "" : "s"}, e.g. ${label}`,
          link: "/time-off",
          dedupeKey: `tor:${id}`,
          exceptUserId: actor.userId,
          // Short Notice: OK it (the Scribe keeps finding coverage) or deny it from the phone (COM2, docs/adr/0033).
          actions: notice === "short" ? approvalActions(`/api/time-off/${id}`, { approve: "OK" }) : undefined,
        });
      }
    })(),
  );
  return { ok: true, id, notice, status, shiftIds: taken, opened: notice === "advance" ? taken : [] };
}

/** Undoes a Short Notice request's hold on the Shifts the Scribe still has; covered ones stay covered. */
async function release(d: DB, orgId: string, id: string, scribeId: string): Promise<string[]> {
  const res = await d
    .update(shifts)
    .set({ postedAt: null, timeOffRequestId: null, personalIncentiveCents: null, postNote: null, coverageOwnerUserId: null })
    .where(and(eq(shifts.orgId, orgId), eq(shifts.timeOffRequestId, id), eq(shifts.scribeId, scribeId)))
    .returning({ id: shifts.id });
  const ids = res.map((r) => r.id);
  if (ids.length) {
    await d
      .update(schema.shiftRequests)
      .set({ status: "denied" })
      .where(and(inArray(schema.shiftRequests.shiftId, ids), eq(schema.shiftRequests.status, "pending")));
  }
  return ids;
}

/** Withdraws (by the Scribe) or denies (by a manager) a request still finding coverage. */
export async function closeTimeOff(
  env: Bindings,
  waitUntil: (p: Promise<unknown>) => void,
  orgId: string,
  id: string,
  outcome: "withdrawn" | "denied",
  onlyScribeId?: string,
): Promise<{ scribeId: string; released: string[] } | null> {
  const d = db(env.DB);
  const res = await d
    .update(tor)
    .set({ status: outcome, decidedAt: nowIso() })
    .where(and(eq(tor.id, id), eq(tor.orgId, orgId), inArray(tor.status, ["finding_coverage", "pending_leave"]), onlyScribeId ? eq(tor.scribeId, onlyScribeId) : undefined))
    .returning({ scribeId: tor.scribeId });
  if (!res[0]) return null;
  const released = await release(d, orgId, id, res[0].scribeId);
  waitUntil(emitLive(env, orgId, { entity: "time_off", id, op: "update" }));
  for (const shiftId of released) waitUntil(emitLive(env, orgId, { entity: "shift", id: shiftId, op: "update" }));
  return { scribeId: res[0].scribeId, released };
}

/**
 * After a Shift changes hands: if it belonged to a Short Notice request and the requester no
 * longer holds any of its Shifts, the request is approved. Runs for portal pickups and for
 * a manager reassigning the Shift on the calendar alike.
 */
export async function settleTimeOff(env: Bindings, orgId: string, shiftId: string): Promise<void> {
  const d = db(env.DB);
  const row = await d
    .select({ torId: tor.id, scribeId: tor.scribeId, status: tor.status, startDate: tor.startDate, endDate: tor.endDate })
    .from(shifts)
    .innerJoin(tor, eq(tor.id, shifts.timeOffRequestId))
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
    .get();
  if (!row || row.status !== "finding_coverage") return;
  // A covered Shift is no longer the requester's Posted Shift.
  await d.update(shifts).set({ postedAt: null }).where(and(eq(shifts.id, shiftId), sql`${shifts.scribeId} is not ${row.scribeId}`));
  const left = await d
    .select({ id: shifts.id })
    .from(shifts)
    .where(and(eq(shifts.timeOffRequestId, row.torId), eq(shifts.scribeId, row.scribeId), eq(shifts.status, "assigned")))
    .get();
  if (left) {
    await emitLive(env, orgId, { entity: "time_off", id: row.torId, op: "update" });
    return;
  }
  const done = await d
    .update(tor)
    .set({ status: "approved", decidedAt: nowIso() })
    .where(and(eq(tor.id, row.torId), eq(tor.status, "finding_coverage")))
    .returning({ id: tor.id });
  if (!done[0]) return;
  await emitLive(env, orgId, { entity: "time_off", id: row.torId, op: "update" });
  const range = row.startDate === row.endDate ? row.startDate : `${row.startDate} to ${row.endDate}`;
  const who = (await d.select({ name: scribes.name }).from(scribes).where(eq(scribes.id, row.scribeId)).get())?.name ?? "A scribe";
  await notify(env, {
    orgId,
    to: { scribeIds: [row.scribeId] },
    kind: "time_off_approved",
    title: `Your time off ${range} is approved`,
    body: "Every shift is covered.",
    link: "/time-off",
    dedupeKey: `tor-approved:${row.torId}`,
  });
  await notify(env, {
    orgId,
    to: { managersOfShift: shiftId },
    kind: "time_off_approved",
    title: `${who}'s time off ${range} is covered`,
    body: "Every shift was picked up.",
    link: "/time-off",
    dedupeKey: `tor-approved:${row.torId}`,
  });
}

/** Time Off Requests with their Shifts, newest first. */
export async function listTimeOff(
  d: DB,
  orgId: string,
  opts: { scribeId?: string; ids?: string[]; since?: string; limit?: number },
): Promise<TimeOffView[]> {
  const where = [eq(tor.orgId, orgId)];
  if (opts.scribeId) where.push(eq(tor.scribeId, opts.scribeId));
  if (opts.ids) where.push(opts.ids.length ? inArray(tor.id, opts.ids) : sql`0`);
  if (opts.since) where.push(or(gte(tor.endDate, opts.since), inArray(tor.status, ["finding_coverage", "pending_leave"]))!);
  const rows = await d
    .select({
      id: tor.id,
      scribeId: tor.scribeId,
      scribeName: scribes.name,
      startDate: tor.startDate,
      endDate: tor.endDate,
      notice: tor.notice,
      status: tor.status,
      reason: tor.reason,
      startTime: tor.startTime,
      endTime: tor.endTime,
      reasonCategory: tor.reasonCategory,
      createdAt: tor.createdAt,
      decidedBy: tor.decidedBy,
    })
    .from(tor)
    .innerJoin(scribes, eq(scribes.id, tor.scribeId))
    .where(and(...where))
    .orderBy(sql`${tor.startDate} desc`)
    .limit(opts.limit ?? 200);
  if (!rows.length) return [];
  const sh = await d
    .select({
      id: shifts.id,
      torId: shifts.timeOffRequestId,
      providerId: shifts.providerId,
      providerName: providers.name,
      siteName: sites.name,
      siteTimezone: sites.timezone,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      scribeId: shifts.scribeId,
      scribeName: scribes.name,
      ownerName: users.name,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
    .leftJoin(users, eq(users.id, shifts.coverageOwnerUserId))
    .where(and(eq(shifts.orgId, orgId), inArray(shifts.timeOffRequestId, rows.map((r) => r.id))))
    .orderBy(asc(shifts.startsAt));
  return rows.map(({ reasonCategory, decidedBy, ...r }) => ({
    ...r,
    okayed: r.status === "finding_coverage" && !!decidedBy,
    // OFF5: the category is for reports and the Scribe's own view only.
    reasonCategory: opts.scribeId ? reasonCategory : null,
    shifts: sh
      .filter((s) => s.torId === r.id)
      .map((s) => ({
        id: s.id,
        providerId: s.providerId,
        providerName: s.providerName,
        siteName: s.siteName,
        siteTimezone: s.siteTimezone,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        coveredBy: s.scribeId && s.scribeId !== r.scribeId ? (s.scribeName ?? "A scribe") : null,
        coveredById: s.scribeId && s.scribeId !== r.scribeId ? s.scribeId : null,
        coverageOwner: r.notice === "advance" ? (s.ownerName ?? "Senior chief scribe") : r.notice === "call_out" ? (s.ownerName ?? null) : null,
      })),
  }));
}

// ---------------------------------------------------------------------------
// Leave of Absence hand-off (OFF4, workstream 4, docs/adr/0028)

/** The Workday steps from Settings > Time off. */
export async function leaveSteps(d: DB, orgId: string): Promise<string> {
  const row = await d.select({ steps: schema.timeOffRules.leaveSteps }).from(schema.timeOffRules).where(eq(schema.timeOffRules.orgId, orgId)).get();
  return row?.steps || DEFAULT_LEAVE_STEPS;
}

/**
 * A Scribe's Leave of Absence notice (30+ days). Workday decides it, so Roster only records it
 * and marks the Shifts in range Pending leave (they stay the Scribe's) until a manager records
 * Workday's answer (Ale's choice on the decision card, 2026-12-17).
 */
export async function createLeave(
  env: Bindings,
  waitUntil: (p: Promise<unknown>) => void,
  actor: Actor,
  scribeId: string,
  input: TimeOffInput,
): Promise<{ ok: true; id: string; shiftIds: string[] } | { ok: false; error: TimeOffProblem | "overlaps_time_off" }> {
  const d = db(env.DB);
  const zone = await orgZone(d, actor.orgId);
  const { orgId } = actor;
  const problem = checkTimeOff({ ...input, leave: true }, dateIn(new Date(), zone));
  if (problem) return { ok: false, error: problem };
  const overlap = await d
    .select({ id: tor.id })
    .from(tor)
    .where(
      and(
        eq(tor.orgId, orgId),
        eq(tor.scribeId, scribeId),
        inArray(tor.status, ["finding_coverage", "pending_leave", "approved"]),
        sql`${tor.startDate} <= ${input.endDate} and ${tor.endDate} >= ${input.startDate}`,
      ),
    )
    .get();
  if (overlap) return { ok: false, error: "overlaps_time_off" };
  const id = newId("tor");
  await d.insert(tor).values({
    id,
    orgId,
    scribeId,
    startDate: input.startDate,
    endDate: input.endDate,
    notice: "leave",
    status: "pending_leave",
    reason: input.reason || null,
    reasonCategory: input.reasonCategory ?? null,
  });
  const marked = await markLeaveShifts(d, orgId, id, scribeId, input.startDate, input.endDate);
  waitUntil(emitLive(env, orgId, { entity: "time_off", id, op: "create" }));
  for (const shiftId of marked) waitUntil(emitLive(env, orgId, { entity: "shift", id: shiftId, op: "update" }));
  waitUntil(
    notify(env, {
      orgId,
      to: marked[0] ? { managersOfShift: marked[0] } : SENIOR_MANAGERS,
      kind: "leave_requested",
      title: `${actor.name} sent a leave of absence notice: ${input.startDate} to ${input.endDate}`,
      body: `${marked.length} shift${marked.length === 1 ? " is" : "s are"} marked Pending leave. Record Workday's decision on Time off.`,
      link: "/time-off",
      dedupeKey: `leave:${id}`,
      exceptUserId: actor.userId,
    }),
  );
  return { ok: true, id, shiftIds: marked };
}

/** Marks the Scribe's Shifts in the leave Pending leave (they keep them, not posted). */
export async function markLeaveShifts(d: DB, orgId: string, torId: string, scribeId: string, startDate: string, endDate: string): Promise<string[]> {
  const held = (await shiftsInRange(d, orgId, scribeId, startDate, endDate)).map((h) => h.id);
  if (!held.length) return [];
  const out: string[] = [];
  for (let i = 0; i < held.length; i += 80) {
    const res = await d
      .update(shifts)
      .set({ timeOffRequestId: torId })
      .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, held.slice(i, i + 80)), eq(shifts.scribeId, scribeId), isNull(shifts.timeOffRequestId)))
      .returning({ id: shifts.id });
    out.push(...res.map((r) => r.id));
  }
  return out;
}

/** Opens a leave's Shifts for coverage, like Advance time off: the Provider's Chief Scribe owns each. */
export async function openLeaveShifts(d: DB, orgId: string, torId: string, scribeId: string, startDate: string, endDate: string): Promise<string[]> {
  await markLeaveShifts(d, orgId, torId, scribeId, startDate, endDate);
  const rows = await d
    .select({ id: shifts.id, providerId: shifts.providerId })
    .from(shifts)
    .where(and(eq(shifts.orgId, orgId), eq(shifts.timeOffRequestId, torId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned")));
  const now = nowIso();
  const opened: string[] = [];
  const owners = new Map<string, string | null>();
  for (const r of rows) {
    if (!owners.has(r.providerId)) owners.set(r.providerId, await chiefFor(d, orgId, r.providerId));
    const res = await d
      .update(shifts)
      .set({ scribeId: null, status: "open", openedAt: now, filledAt: null, postedAt: null, coverageOwnerUserId: owners.get(r.providerId) ?? null })
      .where(and(eq(shifts.id, r.id), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned")))
      .returning({ id: shifts.id });
    if (res[0]) opened.push(r.id);
  }
  return opened;
}

/** A manager records Workday's answer: approved opens the Shifts for coverage; not approved gives them back. */
export async function decideLeave(
  env: Bindings,
  waitUntil: (p: Promise<unknown>) => void,
  orgId: string,
  id: string,
  approved: boolean,
  userId: string,
): Promise<{ scribeId: string; opened: string[]; released: string[] } | null> {
  const d = db(env.DB);
  const res = await d
    .update(tor)
    .set({ status: approved ? "approved" : "denied", decidedAt: nowIso(), decidedBy: userId })
    .where(and(eq(tor.id, id), eq(tor.orgId, orgId), eq(tor.notice, "leave"), eq(tor.status, "pending_leave")))
    .returning({ scribeId: tor.scribeId, startDate: tor.startDate, endDate: tor.endDate });
  const row = res[0];
  if (!row) return null;
  const opened = approved ? await openLeaveShifts(d, orgId, id, row.scribeId, row.startDate, row.endDate) : [];
  const released = approved ? [] : await release(d, orgId, id, row.scribeId);
  waitUntil(emitLive(env, orgId, { entity: "time_off", id, op: "update" }));
  for (const shiftId of [...opened, ...released]) waitUntil(emitLive(env, orgId, { entity: "shift", id: shiftId, op: "update" }));
  waitUntil(
    notify(env, {
      orgId,
      to: { scribeIds: [row.scribeId] },
      kind: approved ? "time_off_approved" : "time_off_denied",
      title: approved ? `Your leave ${row.startDate} to ${row.endDate} is approved` : `Your leave ${row.startDate} to ${row.endDate} wasn't approved in Workday`,
      body: approved ? "Your chief scribe is finding coverage for your shifts." : "Your shifts stay on your schedule. Talk to your chief scribe.",
      link: "/time-off",
      dedupeKey: `leave-decided:${id}`,
    }),
  );
  return { scribeId: row.scribeId, opened, released };
}

/**
 * A manager OKs a Short Notice request still finding coverage (COM2, docs/adr/0033). Nothing
 * changes for the Scribe: it records who looked at it, so it leaves the Approvals list.
 * Null when it isn't a Short Notice request still finding coverage, or someone already OK'd it.
 */
export async function okTimeOff(d: DB, orgId: string, id: string, userId: string): Promise<{ id: string } | null> {
  const [row] = await d
    .update(tor)
    .set({ decidedBy: userId })
    .where(and(eq(tor.orgId, orgId), eq(tor.id, id), eq(tor.notice, "short"), eq(tor.status, "finding_coverage"), isNull(tor.decidedBy)))
    .returning({ id: tor.id });
  return row ?? null;
}
