/**
 * Explain this shift (AI6, docs/adr/0031): what happened to a Shift, from the Activity Log plus
 * its call-outs, running-late notices and clock-in. The events are listed as they are; the AI
 * only turns them into two or three sentences, and the plain account stands in when it can't.
 */
import { and, asc, eq } from "drizzle-orm";
import { storyFacts, type ShiftStory, dateFormat } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { AI_MODEL, type AiRunner } from "../assistant/extract";
import { cleanOutput } from "../assistant/scrub";
import { shiftLabel} from "../assistant/util";
import { timed } from "./ask";

const { shifts, providers, sites, scribes, activityLog } = schema;

const clock = (iso: string, zone: string) => dateFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export async function shiftEvents(d: DB, orgId: string, shiftId: string) {
  const s = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, status: shifts.status, createdAt: shifts.createdAt, siteName: sites.name, timezone: sites.timezone, providerName: providers.name, scribeName: scribes.name, patternId: shifts.patternId })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
    .get();
  if (!s) return null;
  const co = schema.callOuts;
  const ln = schema.lateNotices;
  const ar = schema.attendanceRecords;
  const [log, outs, late, att] = await Promise.all([
    d
      .select({ at: activityLog.createdAt, who: activityLog.actorName, what: activityLog.summary })
      .from(activityLog)
      .where(and(eq(activityLog.orgId, orgId), eq(activityLog.entityType, "shift"), eq(activityLog.entityId, shiftId)))
      .orderBy(asc(activityLog.createdAt))
      .limit(60),
    d.select({ at: co.createdAt, who: scribes.name, status: co.status }).from(co).innerJoin(scribes, eq(scribes.id, co.scribeId)).where(and(eq(co.orgId, orgId), eq(co.shiftId, shiftId))),
    d.select({ at: ln.createdAt, who: scribes.name, minutes: ln.minutes }).from(ln).innerJoin(scribes, eq(scribes.id, ln.scribeId)).where(and(eq(ln.orgId, orgId), eq(ln.shiftId, shiftId))),
    d.select({ in: ar.clockInAt, out: ar.clockOutAt, who: scribes.name, late: ar.lateMinutes, status: ar.status }).from(ar).innerJoin(scribes, eq(scribes.id, ar.scribeId)).where(and(eq(ar.orgId, orgId), eq(ar.shiftId, shiftId))),
  ]);
  const events = [
    { at: s.createdAt, who: "Roster", what: s.patternId ? "created it from a regular schedule" : "created it" },
    ...log.map((l) => ({ at: l.at, who: l.who, what: l.what.charAt(0).toLowerCase() + l.what.slice(1) })),
    ...outs.map((o) => ({ at: o.at, who: o.who, what: `called out${o.status === "denied" ? " (denied)" : o.status === "withdrawn" ? " (withdrawn)" : ""}` })),
    ...late.map((l) => ({ at: l.at, who: l.who, what: `said they were running ${l.minutes >= 30 ? "30+" : l.minutes} minutes late` })),
    ...att.flatMap((a) => [
      ...(a.in ? [{ at: a.in, who: a.who, what: `clocked in at ${clock(a.in, s.timezone)}${a.late ? `, ${a.late} minutes late` : ""}` }] : a.status === "no_show" ? [{ at: s.startsAt, who: a.who, what: "was marked a no-show" }] : []),
      ...(a.out ? [{ at: a.out, who: a.who, what: `clocked out at ${clock(a.out, s.timezone)}` }] : []),
    ]),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return { shift: s, label: shiftLabel(s), events };
}

export async function explainShift(d: DB, ai: AiRunner | undefined, orgId: string, shiftId: string): Promise<ShiftStory | null> {
  const found = await shiftEvents(d, orgId, shiftId);
  if (!found) return null;
  const facts = storyFacts(found.label, found.events.slice(1), found.shift.status, found.shift.scribeName);
  let summary = facts;
  let byAi = false;
  if (ai) {
    try {
      const out = await timed(
        ai.run(AI_MODEL, {
          messages: [
            {
              role: "system",
              content:
                "You explain to a scheduling manager, in two or three plain sentences, what happened to one medical scribe shift. " +
                "Use only the events given, in order; don't guess reasons that aren't stated. No lists, no patient information.",
            },
            { role: "user", content: facts },
          ],
          temperature: 0.2,
          max_tokens: 160,
        }),
      );
      const text = cleanOutput((out as { response?: unknown } | null)?.response as string | undefined, 500);
      if (text && text.length > 20) {
        summary = text;
        byAi = true;
      }
    } catch {
      /* the plain account */
    }
  }
  return { shiftId, label: found.label, events: found.events, facts, summary, byAi };
}
