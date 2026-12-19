/**
 * Division goals (SEN3, docs/adr/0048): a target on an existing metric per Division, per week or
 * month, with this period's number and the last 6 weeks. Senior roles set goals for the Divisions
 * they see; a Chief Scribe for their own.
 */
import { and, eq, inArray } from "drizzle-orm";
import { goalPeriodRange, goalStatus, metricValue, pastWeeks, seesAllDivisions, type DivisionGoalInput, type GoalProgress, type Role } from "@scribe-ops/shared";
import { newId, schema, type DB } from "../db/client";
import { loadFacts, numbersFrom, visibleDivisions } from "./numbers";
import { getTunables } from "../tunables/service";

const { divisionGoals } = schema;
const TREND_WEEKS = 6;

export interface GoalViewer {
  orgId: string;
  userId: string;
  role: Role;
  divisionIds: string[] | null;
  clientIds?: string[] | null;
}

/** Progress on the goals of these Divisions (default: every Division the viewer sees). */
export async function goalProgress(d: DB, v: GoalViewer, today: string, only?: string[]): Promise<GoalProgress[]> {
  const seen = await visibleDivisions(d, v);
  const divs = only ? seen.filter((x) => only.includes(x.id)) : seen;
  if (!divs.length) return [];
  const goals = await d
    .select()
    .from(divisionGoals)
    .where(and(eq(divisionGoals.orgId, v.orgId), inArray(divisionGoals.divisionId, divs.map((x) => x.id))));
  if (!goals.length) return [];
  const weeks = pastWeeks(today, TREND_WEEKS);
  const from = [weeks[0]!.from, `${today.slice(0, 7)}-01`].sort()[0]!;
  const facts = await loadFacts(d, v.orgId, [...new Set(goals.map((g) => g.divisionId))], from, today);
  const name = new Map(divs.map((x) => [x.id, x.name]));
  const t = await getTunables(d, v.orgId);
  const close = { points: t["lead.closePoints"], percent: t["lead.closePercent"] };
  return goals
    .map((g) => {
      const range = goalPeriodRange(g.period, today);
      const set = new Set([g.divisionId]);
      const actual = metricValue(numbersFrom(facts, set, range.from, range.to), g.metric);
      return {
        id: g.id,
        divisionId: g.divisionId,
        divisionName: name.get(g.divisionId) ?? "",
        metric: g.metric,
        target: g.target,
        period: g.period,
        from: range.from,
        to: range.to,
        actual,
        status: goalStatus(g.metric, g.target, actual, close),
        weeks: weeks.map((w) => {
          // A monthly goal's weekly trend compares a week with a quarter of the monthly target for counts.
          const value = metricValue(numbersFrom(facts, set, w.from, w.to), g.metric);
          const weekTarget = g.period === "month" && (g.metric === "call_outs" || g.metric === "late_corrections") ? g.target / 4.33 : g.target;
          return { from: w.from, actual: value, status: goalStatus(g.metric, weekTarget, value, close) };
        }),
        canEdit: canEditGoal(v, g.divisionId),
      };
    })
    .sort((a, b) => a.divisionName.localeCompare(b.divisionName) || a.metric.localeCompare(b.metric));
}

export function canEditGoal(v: Pick<GoalViewer, "role" | "divisionIds">, divisionId: string): boolean {
  return seesAllDivisions(v.role) || (v.divisionIds ?? []).includes(divisionId);
}

export async function setGoal(d: DB, v: GoalViewer, input: DivisionGoalInput): Promise<{ ok: true; id: string } | { ok: false; error: "not_found" | "forbidden" }> {
  const seen = await visibleDivisions(d, v);
  if (!seen.some((x) => x.id === input.divisionId)) return { ok: false, error: "not_found" };
  if (!canEditGoal(v, input.divisionId)) return { ok: false, error: "forbidden" };
  const id = newId("gol");
  const [row] = await d
    .insert(divisionGoals)
    .values({ id, orgId: v.orgId, divisionId: input.divisionId, metric: input.metric, target: input.target, period: input.period, createdBy: v.userId })
    .onConflictDoUpdate({ target: [divisionGoals.divisionId, divisionGoals.metric], set: { target: input.target, period: input.period } })
    .returning({ id: divisionGoals.id });
  return { ok: true, id: row!.id };
}

export async function deleteGoal(d: DB, v: GoalViewer, id: string): Promise<boolean> {
  const g = await d.select().from(divisionGoals).where(and(eq(divisionGoals.id, id), eq(divisionGoals.orgId, v.orgId))).get();
  if (!g) return false;
  const seen = await visibleDivisions(d, v);
  if (!seen.some((x) => x.id === g.divisionId) || !canEditGoal(v, g.divisionId)) return false;
  await d.delete(divisionGoals).where(eq(divisionGoals.id, id));
  return true;
}
