/**
 * Chief daily operations jobs (docs/adr/0047), on the existing triggers (no new cron):
 * - every 5 minutes: an off-hours call-out the on-call chief hasn't answered reaches the Division's chiefs;
 * - hourly: the tomorrow risk check at Settings hour (3 pm), and shift confirmation reminders at 10 am.
 * All times are each company's own (orgs.timezone, docs/adr/0068).
 */
import { and, eq, gte, isNull, lte } from "drizzle-orm";
import { addDays, onCallDateAt, orgHour, orgToday, riskSummary, weekOf } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify, recipients } from "../notifications/notify";
import { onCallForDivision } from "./on-call";
import { risksOn } from "./risks";
import { scribesToRemind } from "./confirmations";
import { getChiefOpsSettings } from "./settings";
import { orgZone } from "../org-zone";
import { orgsForRun } from "../ops/org-batch";

const { callOuts, shifts, providers, users, managerDivisions } = schema;
const MIN = 60_000;
/** Shift confirmation reminders go out at this hour, organization time. */
export const CONFIRM_REMINDER_HOUR = 10;

/** This run's companies for one loop (ops/org-batch.ts, docs/adr/0069). */
const orgIds = (env: Bindings, loop: string): Promise<string[]> => orgsForRun(env, `chief-ops:${loop}`);

/** Every 5 minutes: escalate unanswered off-hours call-outs from the on-call chief to the Division's chiefs. */
export async function runOnCallEscalation(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let sent = 0;
  for (const orgId of await orgIds(env, "runOnCallEscalation")) {
    const s = await getChiefOpsSettings(d, orgId);
    const zone = await orgZone(d, orgId);
    const waiting = await d
      .select({ id: callOuts.id, shiftId: callOuts.shiftId, createdAt: callOuts.createdAt, divisionId: providers.divisionId })
      .from(callOuts)
      .innerJoin(shifts, eq(shifts.id, callOuts.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(
        and(
          eq(callOuts.orgId, orgId),
          eq(callOuts.status, "awaiting_chief"),
          gte(callOuts.createdAt, new Date(now.getTime() - 12 * 60 * MIN).toISOString()),
          lte(callOuts.createdAt, new Date(now.getTime() - s.onCallFirstMinutes * MIN).toISOString()),
        ),
      );
    for (const c of waiting) {
      // Only call-outs that went to an on-call chief first.
      const at = new Date(c.createdAt);
      if (!onCallDateAt(at, s, zone)) continue;
      const onCall = await onCallForDivision(d, orgId, c.divisionId, at);
      if (!onCall) continue;
      const others = (await recipients(env, orgId, { managersOfShift: c.shiftId })).filter((u) => u !== onCall.userId);
      if (!others.length) continue;
      sent += await notify(env, {
        orgId,
        to: { userIds: others },
        kind: "call_out",
        title: "A call-out is still waiting",
        body: `${onCall.name} is on call but hasn't answered in ${s.onCallFirstMinutes} minutes. Approve to post it for coverage.`,
        link: "/coverage",
        dedupeKey: `callout:${c.id}:on-call-escalated`,
        urgent: true,
        noOnCall: true,
        actions: [
          { action: "approve", title: "Approve", path: `/api/coverage/call-outs/${c.id}/approve` },
          { action: "deny", title: "Deny", path: `/api/coverage/call-outs/${c.id}/deny` },
        ],
      });
    }
  }
  return sent;
}

/** Hourly: at Settings hour, each Chief Scribe gets tomorrow's risky shifts in their Divisions. */
export async function runTomorrowRiskCheck(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let sent = 0;
  for (const orgId of await orgIds(env, "runTomorrowRiskCheck")) {
    // The company's own hour and tomorrow (docs/adr/0068).
    const zone = await orgZone(d, orgId);
    const hour = orgHour(zone, now);
    const tomorrow = addDays(orgToday(zone, now), 1);
    const s = await getChiefOpsSettings(d, orgId);
    if (!s.riskCheckOn || hour !== s.riskCheckHour) continue;
    const chiefs = await d
      .select({ userId: users.id, divisionId: managerDivisions.divisionId })
      .from(users)
      .innerJoin(managerDivisions, eq(managerDivisions.userId, users.id))
      .where(and(eq(users.orgId, orgId), eq(users.role, "chief_scribe"), isNull(users.removedAt)));
    if (!chiefs.length) continue;
    // One pass for the whole org, then each chief's Divisions.
    const day = await risksOn(d, orgId, tomorrow, "all", now);
    const byChief = new Map<string, Set<string>>();
    for (const c of chiefs) byChief.set(c.userId, (byChief.get(c.userId) ?? new Set()).add(c.divisionId));
    for (const [userId, divs] of byChief) {
      const mine = day.shifts.filter((x) => x.divisionId && divs.has(x.divisionId) && x.risks.length);
      if (!mine.length) continue;
      const counts = Object.fromEntries(Object.keys(day.counts).map((k) => [k, mine.filter((x) => x.risks.includes(k as never)).length])) as typeof day.counts;
      sent += await notify(env, {
        orgId,
        to: { userIds: [userId] },
        kind: "tomorrow_risks",
        title: `Tomorrow: ${mine.length} shift${mine.length === 1 ? "" : "s"} to check`,
        body: `${riskSummary(counts)}.`,
        link: "/today#tomorrow-risks",
        dedupeKey: `risk:${tomorrow}`,
      });
    }
  }
  return sent;
}

/** Hourly: at 10 am, Scribes with shifts to confirm get a reminder with a one-tap Confirm all. */
export async function runConfirmationReminders(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let sent = 0;
  for (const orgId of await orgIds(env, "runConfirmationReminders")) {
    const zone = await orgZone(d, orgId);
    if (orgHour(zone, now) !== CONFIRM_REMINDER_HOUR) continue;
    const today = orgToday(zone, now);
    const s = await getChiefOpsSettings(d, orgId);
    if (!s.confirmationsOn) continue;
    const list = await scribesToRemind(d, orgId, now);
    for (const r of list) {
      // Once a week, plus once more for any shift inside the "warn days" that's still unconfirmed.
      const soon = r.soonest <= addDays(today, s.unconfirmedWarnDays);
      sent += await notify(env, {
        orgId,
        to: { scribeIds: [r.scribeId] },
        kind: "confirm_shifts",
        title: soon ? "Please confirm your next shift" : `Confirm your shifts for the next ${s.confirmDaysAhead} days`,
        body: `${r.count} shift${r.count === 1 ? "" : "s"} to confirm. Tap Confirm all if you'll be there, or open Roster to change one.`,
        link: "/#confirm",
        dedupeKey: soon ? `confirm-soon:${r.soonest}` : `confirm:${weekOf(today)}`,
        actions: [{ action: "approve", title: "Confirm all", path: "/api/portal/chief-ops/confirmations/all" }],
      });
    }
  }
  return sent;
}

