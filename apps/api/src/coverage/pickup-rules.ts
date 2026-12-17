/**
 * Coverage rules on scribe portal pickups, called by routes/portal.ts: do-not-pair (PRO1) blocks
 * asking for or claiming a Provider's Shifts, and Fair First Claim (OPE6) caps First Claim
 * pickups per week. Shifts Posted for time off are exempt from the cap (a colleague is helping).
 */
import { and, eq } from "drizzle-orm";
import { fairClaimMessage, overFairClaim, weekOf, zonedParts } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { ORG_TIMEZONE } from "../assistant/util";
import { getCoverageSettings } from "./settings";

export interface PickupProblem {
  status: 403 | 409;
  error: "do_not_pair" | "fair_claim_limit";
  message: string;
}

async function shiftFacts(env: Bindings, orgId: string, shiftId: string) {
  return db(env.DB)
    .select({
      providerId: schema.shifts.providerId,
      startsAt: schema.shifts.startsAt,
      tz: schema.sites.timezone,
      incentiveCents: schema.shifts.incentiveCents,
      timeOffRequestId: schema.shifts.timeOffRequestId,
      status: schema.shifts.status,
    })
    .from(schema.shifts)
    .innerJoin(schema.sites, eq(schema.sites.id, schema.shifts.siteId))
    .where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, orgId)))
    .get();
}

/** Why this Scribe may not ask for or claim this Shift, or null. */
export async function pickupProblem(env: Bindings, orgId: string, scribeId: string, shiftId: string, how: "request" | "claim"): Promise<PickupProblem | null> {
  const d = db(env.DB);
  const s = await shiftFacts(env, orgId, shiftId);
  if (!s) return null;
  const avoid = await d
    .select({ kind: schema.providerScribePrefs.kind })
    .from(schema.providerScribePrefs)
    .where(and(eq(schema.providerScribePrefs.providerId, s.providerId), eq(schema.providerScribePrefs.scribeId, scribeId), eq(schema.providerScribePrefs.kind, "avoid")))
    .get();
  if (avoid) return { status: 403, error: "do_not_pair", message: "This provider's shifts go to other scribes. Ask your chief scribe if you think that's a mistake." };
  if (how !== "claim" || s.status !== "open") return null;
  const set = await getCoverageSettings(d, orgId);
  const week = weekOf(zonedParts(s.startsAt, s.tz || ORG_TIMEZONE).date);
  const claims = await d
    .select({ hadIncentive: schema.claimLog.hadIncentive })
    .from(schema.claimLog)
    .where(and(eq(schema.claimLog.scribeId, scribeId), eq(schema.claimLog.weekOf, week)));
  if (overFairClaim(set, claims, !!s.incentiveCents)) return { status: 409, error: "fair_claim_limit", message: fairClaimMessage(set) };
  return null;
}

/** Records a successful First Claim of an Open Shift, for the weekly cap. */
export async function recordClaim(env: Bindings, orgId: string, scribeId: string, shiftId: string): Promise<void> {
  const s = await shiftFacts(env, orgId, shiftId);
  if (!s || s.timeOffRequestId) return;
  const weekOfShift = weekOf(zonedParts(s.startsAt, s.tz || ORG_TIMEZONE).date);
  await db(env.DB).insert(schema.claimLog).values({ orgId, shiftId, scribeId, weekOf: weekOfShift, hadIncentive: !!s.incentiveCents }).onConflictDoNothing();
}
