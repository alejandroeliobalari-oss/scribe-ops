/**
 * Weekly chief check-in pack (SEN1, docs/adr/0048): one page per Chief Scribe for their weekly
 * check-in with the Senior Chief. Last 7 days (to yesterday) against the 7 before: fill rate,
 * time to fill, call-outs, late time card corrections; approvals waiting and overdue Tasks now;
 * Division goal progress; wins (thank-yous to their scribes); and topics to raise. The facts come
 * from Roster; the AI only words the summary, and the plain paragraph stands in when it can't.
 */
import { and, asc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { addDays, packFactsParagraph, type CheckInPack } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { AI_MODEL, type AiRunner } from "../assistant/extract";
import { approvalCounts } from "../manager-ai/today";
import { goalProgress, type GoalViewer } from "./goals";
import { chiefsWithDivisions, loadFacts, numbersFrom, visibleDivisions } from "./numbers";

const { tasks, kudos, scribes, scribeDivisions, checkInTopics, providers, divisions } = schema;

/** The chiefs whose packs this manager may open: every chief in a Division they see (senior roles), or themselves. */
export async function packChiefs(d: DB, v: GoalViewer): Promise<{ userId: string; name: string; divisionIds: string[] }[]> {
  const chiefs = await chiefsWithDivisions(d, v.orgId);
  if (v.role === "chief_scribe") return chiefs.filter((c) => c.userId === v.userId);
  const seen = new Set((await visibleDivisions(d, v)).map((x) => x.id));
  return chiefs.filter((c) => c.divisionIds.some((id) => seen.has(id)));
}

export async function buildPack(d: DB, ai: AiRunner | undefined, v: GoalViewer, chiefUserId: string, today: string, now = new Date()): Promise<CheckInPack | null> {
  const chief = (await packChiefs(d, v)).find((c) => c.userId === chiefUserId);
  if (!chief) return null;
  const to = addDays(today, -1);
  const from = addDays(today, -7);
  const prevFrom = addDays(today, -14);
  const divIds = chief.divisionIds;
  const set = new Set(divIds);
  const [divRows, facts, provs, overdue, wins, topics] = await Promise.all([
    d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(and(eq(divisions.orgId, v.orgId), inArray(divisions.id, divIds))).orderBy(asc(divisions.name)),
    loadFacts(d, v.orgId, divIds, prevFrom, to),
    d.select({ id: providers.id }).from(providers).where(and(eq(providers.orgId, v.orgId), inArray(providers.divisionId, divIds))),
    d
      .select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate })
      .from(tasks)
      .where(and(eq(tasks.orgId, v.orgId), eq(tasks.status, "open"), lt(tasks.dueDate, today), or(eq(tasks.assignedTo, chief.userId), and(isNull(tasks.assignedTo), eq(tasks.createdBy, chief.userId)))))
      .orderBy(asc(tasks.dueDate))
      .limit(20),
    d
      .select({ scribeName: scribes.name, from: kudos.fromName, message: kudos.message, at: kudos.createdAt, fromScribeId: kudos.fromScribeId })
      .from(kudos)
      .innerJoin(scribes, eq(scribes.id, kudos.scribeId))
      .where(
        and(
          eq(kudos.orgId, v.orgId),
          isNull(kudos.hiddenAt),
          gte(kudos.createdAt, `${from}T00:00:00`),
          lte(kudos.createdAt, `${today}T23:59:59`),
          inArray(kudos.scribeId, d.select({ id: scribeDivisions.scribeId }).from(scribeDivisions).where(inArray(scribeDivisions.divisionId, divIds))),
        ),
      )
      .orderBy(sql`${kudos.createdAt} desc`)
      .limit(12),
    d
      .select({ id: checkInTopics.id, text: checkInTopics.text, by: checkInTopics.createdByName, createdAt: checkInTopics.createdAt })
      .from(checkInTopics)
      .where(and(eq(checkInTopics.orgId, v.orgId), eq(checkInTopics.chiefUserId, chief.userId), isNull(checkInTopics.doneAt)))
      .orderBy(asc(checkInTopics.createdAt)),
  ]);
  const numbers = numbersFrom(facts, set, from, to);
  const previous = numbersFrom(facts, set, prevFrom, addDays(from, -1));
  const approvals = await approvalCounts(d, { orgId: v.orgId, userId: chief.userId, name: chief.name, providers: provs.map((p) => p.id), divisionIds: divIds }, now);
  const goals = await goalProgress(d, v, today, divIds);
  const facts2: Omit<CheckInPack, "summary" | "byAi"> = {
    chief: { id: chief.userId, name: chief.name },
    divisions: divRows,
    from,
    to,
    numbers,
    previous,
    approvalsWaiting: approvals.map((a) => ({ key: a.key, label: a.label, count: a.count })),
    lateCorrections: numbers.lateCorrections,
    overdueTasks: overdue.flatMap((t) => (t.dueDate ? [{ id: t.id, title: t.title, dueDate: t.dueDate }] : [])),
    goals,
    wins: wins.map((w) => ({ scribeName: w.scribeName, from: w.from, message: w.message, at: w.at, peer: !!w.fromScribeId })),
    topics,
  };
  const plain = packFactsParagraph(facts2);
  const worded = await wordSummary(ai, facts2, plain);
  return { ...facts2, summary: worded.text, byAi: worded.byAi };
}

/** The AI rewords the plain paragraph for a check-in; it gets counts only (no messages or notes). */
async function wordSummary(ai: AiRunner | undefined, f: Omit<CheckInPack, "summary" | "byAi">, plain: string): Promise<{ text: string; byAi: boolean }> {
  if (!ai) return { text: plain, byAi: false };
  try {
    const numbersOnly = {
      chief: f.chief.name,
      divisions: f.divisions.map((x) => x.name),
      lastWeek: f.numbers,
      weekBefore: f.previous,
      approvalsWaiting: f.approvalsWaiting.reduce((s, a) => s + a.count, 0),
      overdueTasks: f.overdueTasks.length,
      goals: f.goals.map((g) => ({ division: g.divisionName, metric: g.metric, target: g.target, actual: g.actual, status: g.status })),
      thankYous: f.wins.length,
      topics: f.topics.length,
    };
    const out = await ai.run(AI_MODEL, {
      messages: [
        {
          role: "system",
          content:
            "You write a short, plain summary (50 to 100 words) for a Senior Chief Scribe's weekly check-in with one Chief Scribe. " +
            "Use only the facts given; never invent numbers, names or causes. Lead with what needs attention, then what went well. " +
            "Fill rate is a share (0.92 = 92%). No headings, no bullet points, no patient information.",
        },
        { role: "user", content: `Facts as JSON:\n${JSON.stringify(numbersOnly)}\n\nPlain version:\n${plain}` },
      ],
      temperature: 0.2,
      max_tokens: 260,
    });
    const text = (out as { response?: unknown } | null)?.response;
    if (typeof text !== "string" || text.trim().length < 30) throw new Error("empty");
    return { text: text.trim().slice(0, 1000), byAi: true };
  } catch {
    return { text: plain, byAi: false };
  }
}
