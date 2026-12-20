/**
 * Taking an Open or Posted Shift, shared by the scribe portal (routes/portal.ts) and Reply YES
 * texts (shift-tools/sms-reply.ts): ask for it (Request mode, any Posted Shift, or a Partial
 * Pickup) or claim it (First Claim, or a Shift Posted for time off). The rules are the portal's:
 * In Training and On Probation can't pick up, overlaps and unmet shift rules (provider needs, credentials, training) block, do-not-pair
 * and Fair First Claim apply, and a Pickup Waitlist hold keeps a reopened Shift for the waitlisted.
 */
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import {
  BLOCKING_WARNINGS,
  PARTIAL_MIN_MINUTES,
  PICKUP_RULE_WARNINGS,
  pickupBlock,
  splitRanges,
  type NotificationAction,
  type PartialPickupInput,
  type ShiftWarning,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import { notify } from "../notifications/notify";
import { shiftLabel } from "../activity/record";
import { warningsFor } from "../shifts/warnings";
import { pickupProblem, recordClaim } from "../coverage/pickup-rules";
import { dateIn } from "../assistant/util";
import { published } from "../shifts/published";
import { holdBlocks } from "./waitlist";
import { orgZone } from "../org-zone";

const { shifts, shiftRequests: reqs, scribes } = schema;

export interface Actor {
  orgId: string;
  /** The Scribe's user account (never notified about their own action). */
  userId: string;
  name: string;
  exec: { waitUntil(p: Promise<unknown>): void };
}

export type TakeError = { ok: false; status: 403 | 404 | 409 | 400; error: string; message?: string };
export type TakeResult = { ok: true; kind: "claimed"; shiftId: string } | { ok: true; kind: "requested"; requestId: string; existing?: boolean } | TakeError;

const S = (col: string) => sql.raw(`"shifts"."${col}"`);
const notOver = sql`julianday(${S("ends_at")}) > julianday('now')`;
const fail = (status: TakeError["status"], error: string, message?: string): TakeError => ({ ok: false, status, error, ...(message ? { message } : {}) });

/** A shift rule the Scribe doesn't meet, as the pickup's refusal ("needs" keeps its old error code). */
function ruleProblem(warnings: ShiftWarning[]): TakeError | null {
  const w = warnings.find((x) => (PICKUP_RULE_WARNINGS as readonly string[]).includes(x.kind));
  if (!w) return null;
  return fail(409, w.kind === "needs" ? "needs" : "rule", w.message);
}

/** Why a Scribe can't pick up shifts right now (In Training, On Probation, inactive), or null. */
export async function blockOf(env: Bindings, orgId: string, scribeId: string) {
  const zone = await orgZone(db(env.DB), orgId);
  const s = await db(env.DB)
    .select({ active: scribes.active, soloFrom: scribes.soloFrom, onProbation: scribes.onProbation })
    .from(scribes)
    .where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId)))
    .get();
  if (!s) return { block: "inactive" as const, soloFrom: null };
  return { block: pickupBlock(s, dateIn(new Date(), zone)), soloFrom: s.soloFrom };
}

/** Overlaps with my other Shifts for a Partial Pickup's part only (the rest of the Shift isn't mine). */
async function partConflicts(env: Bindings, orgId: string, scribeId: string, shiftId: string, part: { startsAt: string; endsAt: string }): Promise<ShiftWarning[]> {
  const rows = await db(env.DB)
    .select({ id: shifts.id })
    .from(shifts)
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.scribeId, scribeId),
        ne(shifts.id, shiftId),
        ne(shifts.status, "cancelled"),
        sql`julianday(${shifts.startsAt}) < julianday(${part.endsAt})`,
        sql`julianday(${shifts.endsAt}) > julianday(${part.startsAt})`,
      ),
    );
  return rows.length ? [{ kind: "conflict", message: "Overlaps another of your shifts" }] : [];
}

/** Ask for a Shift (or part of an Open Shift); a manager approves. */
export async function requestShift(env: Bindings, a: Actor, scribeId: string, shiftId: string, part?: PartialPickupInput | null): Promise<TakeResult> {
  const { orgId } = a;
  const d = db(env.DB);
  const shift = await d
    .select({
      status: shifts.status,
      fillMode: shifts.fillMode,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      scribeId: shifts.scribeId,
      postedAt: shifts.postedAt,
      timeOffRequestId: shifts.timeOffRequestId,
    })
    .from(shifts)
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId), published()))
    .get();
  if (!shift) return fail(404, "not_found");
  const posted = shift.status === "assigned" && !!shift.postedAt && shift.scribeId !== scribeId;
  if ((shift.status !== "open" && !posted) || Date.parse(shift.endsAt) <= Date.now()) return fail(409, "not_open");
  if (posted && shift.timeOffRequestId) return fail(409, "claim_instead");
  // A part can be offered for any Open Shift, whatever its Fill Mode; a manager always approves it.
  if (part) {
    if (shift.status !== "open") return fail(409, "not_open");
    const r = splitRanges(shift, part, 30);
    if ("problem" in r) return fail(400, `part_${r.problem}`);
    if (Date.parse(r.part.endsAt) - Date.parse(r.part.startsAt) < PARTIAL_MIN_MINUTES * 60_000) return fail(400, "part_too_short");
  } else if (shift.status === "open" && shift.fillMode !== "request") return fail(409, "wrong_fill_mode");
  const { block } = await blockOf(env, orgId, scribeId);
  if (block) return fail(403, block);
  if (await holdBlocks(env, orgId, shiftId, scribeId)) return fail(409, "waitlist_hold");

  const existing = await d
    .select({ id: reqs.id })
    .from(reqs)
    .where(and(eq(reqs.shiftId, shiftId), eq(reqs.scribeId, scribeId), eq(reqs.status, "pending")))
    .get();
  if (existing) return { ok: true, kind: "requested", requestId: existing.id, existing: true };
  const problem = await pickupProblem(env, orgId, scribeId, shiftId, "request");
  if (problem) return fail(problem.status, problem.error, problem.message);
  let warnings = await warningsFor(env, orgId, scribeId, shiftId);
  if (part) warnings = [...warnings.filter((w) => w.kind !== "conflict"), ...(await partConflicts(env, orgId, scribeId, shiftId, part))];
  if (warnings.some((w) => BLOCKING_WARNINGS.includes(w.kind))) return fail(409, "conflict");
  // Shift rules (docs/adr/0064) limit portal pickups: provider needs (Spanish speaker, gender
  // preference), credentials, training. Managers can still assign unless a rule is a hard block.
  const ruled = ruleProblem(warnings);
  if (ruled) return ruled;
  const row = {
    id: newId("srq"),
    orgId,
    shiftId,
    scribeId,
    status: "pending" as const,
    partStartsAt: part ? new Date(part.startsAt).toISOString() : null,
    partEndsAt: part ? new Date(part.endsAt).toISOString() : null,
  };
  await d.insert(reqs).values(row);
  a.exec.waitUntil(emitLive(env, orgId, { entity: "shift_request", id: row.id, op: "create" }));
  // Approve or deny straight from the bell or the phone notification (MOB1).
  tellManagers(env, a, "pickup_requested", part ? `${a.name} offered to take part of a shift` : `${a.name} asked to pick up a shift`, shiftId, warnings, [
    { action: "approve", title: "Approve", path: `/api/open-shifts/requests/${row.id}/approve` },
    { action: "deny", title: "Deny", path: `/api/open-shifts/requests/${row.id}/deny` },
  ], part ? partText(part, shift) : "");
  return { ok: true, kind: "requested", requestId: row.id };
}

/** " · part: 1:00 PM – 5:00 PM" in the Site's time zone is shown by the web app; the bell gets plain UTC-free text. */
function partText(part: PartialPickupInput, shift: { startsAt: string; endsAt: string }): string {
  const h = (a: string, b: string) => Math.round(((Date.parse(b) - Date.parse(a)) / 3_600_000) * 10) / 10;
  return ` · part: ${h(part.startsAt, part.endsAt)} of ${h(shift.startsAt, shift.endsAt)} hours`;
}

/** Take an Open Shift in First Claim mode, or a Shift Posted for time off (atomic: the first claim wins). */
export async function claimShift(env: Bindings, a: Actor, scribeId: string, shiftId: string): Promise<TakeResult> {
  const { orgId } = a;
  const d = db(env.DB);
  const { block } = await blockOf(env, orgId, scribeId);
  if (block) return fail(403, block);
  if (await holdBlocks(env, orgId, shiftId, scribeId)) return fail(409, "waitlist_hold");
  const problem = await pickupProblem(env, orgId, scribeId, shiftId, "claim");
  if (problem) return fail(problem.status, problem.error, problem.message);
  const warnings = await warningsFor(env, orgId, scribeId, shiftId);
  if (warnings.some((w) => BLOCKING_WARNINGS.includes(w.kind))) return fail(409, "conflict");
  const ruled = ruleProblem(warnings);
  if (ruled) return ruled;
  const target = await d
    .select({ status: shifts.status, fillMode: shifts.fillMode, scribeId: shifts.scribeId, postedAt: shifts.postedAt, torId: shifts.timeOffRequestId })
    .from(shifts)
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
    .get();
  if (!target) return fail(404, "not_found");
  // A Shift Posted for time off: the poster still holds it until this claim moves it.
  const forTimeOff = target.status === "assigned" && !!target.postedAt && !!target.torId && !!target.scribeId && target.scribeId !== scribeId;
  const fromScribeId = forTimeOff ? target.scribeId : null;
  const claimed = await d
    .update(shifts)
    .set({ scribeId, status: "assigned", filledAt: nowIso(), postedAt: null })
    .where(
      and(
        eq(shifts.id, shiftId),
        eq(shifts.orgId, orgId),
        notOver,
        published(),
        fromScribeId
          ? and(eq(shifts.status, "assigned"), eq(shifts.scribeId, fromScribeId), isNotNull(shifts.postedAt), isNotNull(shifts.timeOffRequestId))
          : and(eq(shifts.status, "open"), eq(shifts.fillMode, "first_claim")),
      ),
    )
    .returning({ id: shifts.id });
  if (!claimed[0]) {
    if (!forTimeOff && target.status === "open" && target.fillMode !== "first_claim") return fail(409, "wrong_fill_mode");
    if (forTimeOff || target.status !== "open") return fail(409, "already_filled");
    return fail(409, "not_open");
  }
  await d.update(reqs).set({ status: "denied" }).where(and(eq(reqs.shiftId, shiftId), eq(reqs.status, "pending")));
  const ev = { env, orgId };
  publish(a.exec, ev, { type: "shift.scribe_changed", shiftId, fromScribeId, toScribeId: scribeId, actorUserId: a.userId, via: "pickup" });
  if (!fromScribeId) publish(a.exec, ev, { type: "shift.filled", shiftId, scribeId });
  if (!fromScribeId) a.exec.waitUntil(recordClaim(env, orgId, scribeId, shiftId));
  publish(a.exec, ev, { type: "shift.picked_up", shiftId, scribeId, fromScribeId });
  a.exec.waitUntil(emitLive(env, orgId, { entity: "shift", id: shiftId, op: "update" }));
  tellManagers(env, a, "shift_claimed", fromScribeId ? `${a.name} covered a shift for time off` : `${a.name} picked up an open shift`, shiftId, warnings);
  return { ok: true, kind: "claimed", shiftId };
}

/**
 * Whichever fits the Shift: claim a First Claim Open Shift or one Posted for time off, otherwise
 * ask for it. Used by Reply YES, where the Scribe doesn't choose.
 */
export async function takeShift(env: Bindings, a: Actor, scribeId: string, shiftId: string): Promise<TakeResult> {
  const s = await db(env.DB)
    .select({ status: shifts.status, fillMode: shifts.fillMode, postedAt: shifts.postedAt, torId: shifts.timeOffRequestId })
    .from(shifts)
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, a.orgId)))
    .get();
  if (!s) return fail(404, "not_found");
  const claim = (s.status === "open" && s.fillMode === "first_claim") || (s.status === "assigned" && !!s.postedAt && !!s.torId);
  return claim ? claimShift(env, a, scribeId, shiftId) : requestShift(env, a, scribeId, shiftId);
}

/** Tells the managers what a Scribe did, with any Shift Warnings (e.g. overtime). */
export function tellManagers(
  env: Bindings,
  a: Actor,
  kind: "pickup_requested" | "shift_claimed" | "shift_posted" | "time_off_requested",
  title: string,
  shiftId: string,
  warnings: ShiftWarning[],
  actions?: NotificationAction[],
  extra = "",
) {
  const { orgId } = a;
  const link = kind === "shift_claimed" ? "/" : "/open-shifts";
  a.exec.waitUntil(
    (async () => {
      const label = ((await shiftLabel(db(env.DB), orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
      const warn = warnings.length ? ` ⚠ ${warnings.map((w) => w.message).join("; ")}` : "";
      await notify(env, { orgId, to: { managersOfShift: shiftId }, kind, title, body: `${label}${extra}${warn}`, link, dedupeKey: `${kind}:${shiftId}:${a.userId}:${Date.now()}`, actions });
    })(),
  );
}
