/**
 * Pattern change preview (SCH11): what saving a regular schedule would do to future Shifts.
 * Owned by workstream 3: Calendar and scheduling.
 */
import { and, eq, inArray } from "drizzle-orm";
import { localDate, type PatternPreview, type PatternPreviewItem } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { planPattern } from "./generate";

export type PatternRow = typeof schema.weeklyPatterns.$inferSelect;

export async function previewPattern(d: DB, orgId: string, pattern: PatternRow, previous?: PatternRow): Promise<PatternPreview> {
  const plan = await planPattern(d, pattern, { previous });
  const ids = [...new Set([pattern.scribeId, ...plan.existing.map((r) => r.scribeId)].filter((x): x is string => !!x))];
  const names = new Map(
    ids.length
      ? (await d.select({ id: schema.scribes.id, name: schema.scribes.name }).from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), inArray(schema.scribes.id, ids)))).map((r) => [r.id, r.name])
      : [],
  );
  const name = (id: string | null | undefined) => (id ? (names.get(id) ?? null) : null);
  const byId = new Map(plan.existing.map((r) => [r.id, r]));
  const items: PatternPreviewItem[] = [];
  for (const r of plan.inserts) {
    items.push({ date: localDate(r.startsAt, plan.tz), change: "add", after: { startsAt: r.startsAt, endsAt: r.endsAt, scribeName: name(r.scribeId) } });
  }
  for (const id of plan.toDelete) {
    const r = byId.get(id)!;
    items.push({ date: localDate(r.startsAt, plan.tz), change: "remove", before: { startsAt: r.startsAt, endsAt: r.endsAt, scribeName: name(r.scribeId) } });
  }
  for (const u of plan.updates) {
    const r = u.before;
    const after = { startsAt: u.set.startsAt ?? r.startsAt, endsAt: u.set.endsAt ?? r.endsAt, scribeName: name(u.set.scribeId !== undefined ? u.set.scribeId : r.scribeId) };
    const moved = after.startsAt !== r.startsAt || after.endsAt !== r.endsAt || u.set.siteId !== undefined;
    items.push({
      date: localDate(r.startsAt, plan.tz),
      change: moved ? "move" : u.set.scribeId !== undefined ? "reassign" : "move",
      before: { startsAt: r.startsAt, endsAt: r.endsAt, scribeName: name(r.scribeId) },
      after,
    });
  }
  items.sort((a, b) => a.date.localeCompare(b.date));
  return { items, closedDays: plan.closedDays, keptExceptions: plan.keptExceptions, timezone: plan.tz };
}
