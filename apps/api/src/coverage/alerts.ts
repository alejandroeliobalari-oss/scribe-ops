/**
 * Reaching people about an unfilled Shift: the escalation ladder (OPE1) and the Standby list
 * (OPE5). Notifications go through notify() (workstream 6 adds push and SMS), and every step is
 * written to coverage_log (OPE9).
 */
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { escalationDue, formatIncentive, suggestIncentive, zonedParts, type EscalationStep } from "@scribe-ops/shared";
import { scribesForSite } from "../clients/wall";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

import { shiftLabel } from "../activity/record";
import { notify } from "../notifications/notify";
import { notifyOpenShift } from "../notifications/subscribers";
import { fillHistory, loadGapRows, logCoverage } from "./board";
import { getCoverageSettings } from "./settings";
import { orgZone } from "../org-zone";
import { orgRowsForRun } from "../ops/org-batch";

const { shifts, coverageLog } = schema;

const label = async (env: Bindings, orgId: string, shiftId: string) =>
  ((await shiftLabel(db(env.DB), orgId, shiftId)) ?? "a shift").replace(/ · [^·]+$/, "");

/** Asks the Scribes on standby for the Shift's day to take it. Returns how many were asked. */
export async function pingStandby(env: Bindings, orgId: string, shiftId: string, userId: string | null): Promise<number> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const t = await d
    .select({ startsAt: shifts.startsAt, tz: schema.sites.timezone, holder: shifts.scribeId, siteId: shifts.siteId })
    .from(shifts)
    .innerJoin(schema.sites, eq(schema.sites.id, shifts.siteId))
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
    .get();
  if (!t) return 0;
  const day = zonedParts(t.startsAt, t.tz || zone).date;
  const rows = await d
    .select({ scribeId: schema.standby.scribeId })
    .from(schema.standby)
    .where(and(eq(schema.standby.orgId, orgId), eq(schema.standby.date, day)));
  const reach = await scribesForSite(d, orgId, t.siteId); // the client wall (docs/adr/0035)
  const ids = rows.map((r) => r.scribeId).filter((id) => id !== t.holder && (reach === "all" || reach.has(id)));
  if (!ids.length) return 0;
  const n = await notify(env, {
    orgId,
    to: { scribeIds: ids },
    kind: "standby_call",
    title: "You're on standby: can you take this shift?",
    body: await label(env, orgId, shiftId),
    link: "/open-shifts",
    dedupeKey: `standby:${shiftId}:${day}`,
  });
  if (n) await logCoverage(env, orgId, [shiftId], "standby_pinged", userId);
  return n;
}

/** Escalation ladder, every 5 minutes: re-announce, then alert the Chief Scribe (and ask standby). */
export async function runEscalation(env: Bindings, now = Date.now()): Promise<{ reannounced: number; alerted: number }> {
  const d = db(env.DB);
  const orgs = await orgRowsForRun(env, "escalation");
  let reannounced = 0;
  let alerted = 0;
  for (const { id: orgId } of orgs) {
    const set = await getCoverageSettings(d, orgId);
    if (!set.escalationOn) continue;
    // Only real Open Shifts climb the ladder; a Shift Posted for time off is its Scribe's to cover.
    const gaps = (await loadGapRows(env, orgId, undefined)).filter((g) => g.status === "open");
    if (!gaps.length) continue;
    const ids = gaps.map((g) => g.id);
    const log = await d
      .select({ shiftId: coverageLog.shiftId, kind: coverageLog.kind, at: coverageLog.createdAt })
      .from(coverageLog)
      .where(and(eq(coverageLog.orgId, orgId), inArray(coverageLog.shiftId, ids), notInArray(coverageLog.kind, ["announced", "standby_pinged", "call_out"])));
    let history: Awaited<ReturnType<typeof fillHistory>> | null = null;
    for (const g of gaps.slice(0, 50)) {
      const openedAt = g.openedAt ?? g.createdAt;
      // Steps taken before the Shift last opened don't count.
      const done = new Set(log.filter((l) => l.shiftId === g.id && l.at >= openedAt).map((l) => l.kind as EscalationStep));
      for (const step of escalationDue({ openedAt, startsAt: g.startsAt }, now, set, done)) {
        if (step === "reannounced") {
          await notifyOpenShift(env, orgId, g.id, null);
          await logCoverage(env, orgId, [g.id], "reannounced", null);
          reannounced++;
        } else {
          history ??= await fillHistory(env, orgId);
          const tip = suggestIncentive({ siteId: g.siteId, startsAt: g.startsAt, incentiveCents: g.incentiveCents }, history, now);
          const hoursLeft = Math.max(1, Math.round((Date.parse(g.startsAt) - now) / 3_600_000));
          await notify(env, {
            orgId,
            to: { managersOfShift: g.id },
            kind: "coverage_alert",
            title: `Still no scribe, starts in ${hoursLeft} h`,
            body: `${g.providerName} · ${g.siteName}${tip?.cents ? `. Suggested bonus: ${formatIncentive(tip.cents)} (${tip.reason.toLowerCase()})` : ""}`,
            link: "/coverage",
            dedupeKey: `escalate:${g.id}:${openedAt}`,
          });
          await logCoverage(env, orgId, [g.id], "chief_alerted", null);
          await pingStandby(env, orgId, g.id, null);
          alerted++;
        }
      }
    }
  }
  return { reannounced, alerted };
}

