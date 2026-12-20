/**
 * Coverage rules on scribe portal pickups, called by routes/portal.ts: do-not-pair (PRO1) blocks
 * asking for or claiming a Provider's Shifts, and Fair First Claim (OPE6) caps First Claim
 * pickups per week. Shifts Posted for time off are exempt from the cap (a colleague is helping).
 */
import { and, eq } from "drizzle-orm";
import { fairClaimMessage, overFairClaim, weekOf, zonedParts } from "@scribe-ops/shared";
import { clientsOfScribes, loadWall } from "../clients/wall";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

import { getCoverageSettings } from "./settings";
import { orgZone } from "../org-zone";

export interface PickupProblem {
  status: 403 | 404 | 409;
  error: "do_not_pair" | "fair_claim_limit" | "not_found";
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
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const s = await shiftFacts(env, orgId, shiftId);
  if (!s) return null;
  if (!(await scribeMaySeeShift(d, orgId, scribeId, shiftId))) return { status: 404, error: "not_found", message: "That shift isn't available." };
  const avoid = await d
    .select({ kind: schema.providerScribePrefs.kind })
    .from(schema.providerScribePrefs)
    .where(and(eq(schema.providerScribePrefs.providerId, s.providerId), eq(schema.providerScribePrefs.scribeId, scribeId), eq(schema.providerScribePrefs.kind, "avoid")))
    .get();
  if (avoid) return { status: 403, error: "do_not_pair", message: "This provider's shifts go to other scribes. Ask your chief scribe if you think that's a mistake." };
  if (how !== "claim" || s.status !== "open") return null;
  const set = await getCoverageSettings(d, orgId);
  const week = weekOf(zonedParts(s.startsAt, s.tz || zone).date);
  const claims = await d
    .select({ hadIncentive: schema.claimLog.hadIncentive })
    .from(schema.claimLog)
    .where(and(eq(schema.claimLog.scribeId, scribeId), eq(schema.claimLog.weekOf, week)));
  if (overFairClaim(set, claims, !!s.incentiveCents)) return { status: 409, error: "fair_claim_limit", message: fairClaimMessage(set) };
  return null;
}

/** Records a successful First Claim of an Open Shift, for the weekly cap. */
export async function recordClaim(env: Bindings, orgId: string, scribeId: string, shiftId: string): Promise<void> {
  const zone = await orgZone(db(env.DB), orgId);
  const s = await shiftFacts(env, orgId, shiftId);
  if (!s || s.timeOffRequestId) return;
  const weekOfShift = weekOf(zonedParts(s.startsAt, s.tz || zone).date);
  await db(env.DB).insert(schema.claimLog).values({ orgId, shiftId, scribeId, weekOf: weekOfShift, hadIncentive: !!s.incentiveCents }).onConflictDoNothing();
}

/** The client wall (docs/adr/0035): a Scribe only sees and picks up Shifts at Sites of their own Clients (or Sites with no Client). */
export async function scribeMaySeeShift(d: ReturnType<typeof db>, orgId: string, scribeId: string, shiftId: string): Promise<boolean> {
  const row = await d.select({ siteId: schema.shifts.siteId }).from(schema.shifts).where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, orgId))).get();
  if (!row) return false;
  const wall = await loadWall(d, orgId);
  const site = wall.siteGroup.get(row.siteId);
  if (!wall.on || !site) return true;
  return ((await clientsOfScribes(d, orgId, wall, [scribeId])).get(scribeId) ?? []).includes(site);
}
