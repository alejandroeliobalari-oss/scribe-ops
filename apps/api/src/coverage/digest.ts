/**
 * Daily Open Shift Digest (OPE4): a morning email to each eligible Scribe listing the Open Shifts
 * they could pick up in the next few days, since many never open the portal. Off until a senior
 * manager turns it on in Settings > Coverage. Skips Shifts that would conflict or fall on their time off.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import { formatShiftWhen, pickupBlock, shiftPerks, dateFormat } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { dateIn } from "../assistant/util";
import { adminName, firstName } from "../email/context";
import { deliver } from "../email/outbox";
import { loadGapRows, toTarget } from "./board";
import { loadRanker } from "./facts";
import { getCoverageSettings } from "./settings";
import { orgZone, orgZonesForRun } from "../org-zone";
import { companyAppUrl } from "../company/identity";

/** Local hour in the org's time zone. */
const hourIn = (at: Date, timeZone: string) => Number(dateFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(at));

export async function runDigest(env: Bindings, at = new Date()): Promise<{ sent: number }> {
  const d = db(env.DB);
  const orgs = await orgZonesForRun(env, "open-shift-digest");
  let sent = 0;
  for (const { id: orgId, tz } of orgs) {
    const set = await getCoverageSettings(d, orgId);
    if (!set.digestOn || hourIn(at, tz) !== set.digestHour) continue;
    sent += await sendDigest(env, orgId, set.digestDays, at);
  }
  return { sent };
}

export async function sendDigest(env: Bindings, orgId: string, days: number, at = new Date()): Promise<number> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  // Without Google connected every digest would wait in the outbox to be sent by hand: skip.
  const google = await d.select({ orgId: schema.googleConnections.orgId }).from(schema.googleConnections).where(eq(schema.googleConnections.orgId, orgId)).get();
  if (!google) return 0;
  const gaps = await loadGapRows(env, orgId, undefined, days);
  if (!gaps.length) return 0;
  const ranker = await loadRanker(env, orgId, gaps.map(toTarget));
  // Which Scribes could take each Shift: eligible in Smart Assign terms (no conflict, time off or do-not-pair).
  const forScribe = new Map<string, typeof gaps>();
  for (const g of gaps) {
    for (const c of ranker.rank(toTarget(g))) if (c.eligible) forScribe.set(c.scribeId, [...(forScribe.get(c.scribeId) ?? []), g]);
  }
  const today = dateIn(at, zone);
  const people = await d
    .select({ id: schema.scribes.id, name: schema.scribes.name, personal: schema.scribes.personalEmail, active: schema.scribes.active, soloFrom: schema.scribes.soloFrom, onProbation: schema.scribes.onProbation })
    .from(schema.scribes)
    .where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.active, true), isNotNull(schema.scribes.personalEmail)));
  const from = await adminName(env, orgId);
  const appUrl = await companyAppUrl(env, orgId);
  let sent = 0;
  for (const p of people) {
    const list = forScribe.get(p.id);
    if (!list?.length || pickupBlock(p, today) || !p.personal) continue;
    const lines = list.slice(0, 15).map((g) => `• ${formatShiftWhen(g)} · ${g.providerName} · ${g.siteName}${shiftPerks({ incentiveCents: g.incentiveCents })}`);
    const more = list.length > 15 ? `\n…and ${list.length - 15} more.` : "";
    const res = await deliver(env, {
      orgId,
      kind: "open_shift_digest",
      to: p.personal,
      toName: p.name,
      subject: `${list.length} open shift${list.length === 1 ? "" : "s"} you could pick up`,
      body: `Hi ${firstName(p.name)},\n\nThese shifts still need a scribe and fit your schedule:\n\n${lines.join("\n")}${more}\n\nPick one up in Roster: ${appUrl}/open-shifts\n\n${from}`,
      dedupeKey: `digest:${p.id}:${today}`,
    });
    if (res.status === "sent") sent++;
  }
  return sent;
}
