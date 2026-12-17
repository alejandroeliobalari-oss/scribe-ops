/**
 * Splitting a Shift into pieces, shared by partial-day time off (OFF2, workstream 4) and partial
 * pickups (OPE11, workstream 2). The ranges come from splitRanges() in @scribe-ops/shared.
 *
 * The original row keeps the EARLIEST piece, its id, its Attendance Record and its Weekly Pattern
 * slot (marked isException, so the generator never recreates the full Shift). Every other piece
 * is a new Shift copying the original's Provider, Site, Scribe, status, perks and notes, with no
 * pattern link. Callers then change whichever piece they need (e.g. open the middle one).
 */
import { and, eq } from "drizzle-orm";
import { splitRanges, type SplitProblem } from "@scribe-ops/shared";
import { newId, schema, type DB } from "../db/client";

const { shifts } = schema;

export type SplitResult =
  | { ok: true; before: string | null; part: string; after: string | null }
  | { ok: false; error: SplitProblem | "not_found" };

/**
 * Cuts the Shift around [range.startsAt, range.endsAt) (ISO instants). Returns the ids of the
 * pieces before, the part asked for, and after. Nothing changes when the split isn't possible.
 */
export async function splitShift(d: DB, orgId: string, shiftId: string, range: { startsAt: string; endsAt: string }): Promise<SplitResult> {
  const row = await d.select().from(shifts).where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId))).get();
  if (!row || row.status === "cancelled") return { ok: false, error: "not_found" };
  const r = splitRanges(row, range);
  if ("problem" in r) return { ok: false, error: r.problem };

  const pieces = [r.before, r.part, r.after].filter((p): p is { startsAt: string; endsAt: string } => !!p);
  const [first, ...rest] = pieces;
  const { id: _id, createdAt: _c, ...copy } = row;
  const ids = [shiftId];
  const inserts = rest.map((p) => {
    const id = newId("shf");
    ids.push(id);
    return { ...copy, id, startsAt: p.startsAt, endsAt: p.endsAt, patternId: null, patternStartsAt: null, isException: true };
  });
  await d
    .update(shifts)
    .set({ startsAt: first!.startsAt, endsAt: first!.endsAt, isException: row.patternId ? true : row.isException })
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)));
  if (inserts.length) await d.insert(shifts).values(inserts);
  const at = (p: { startsAt: string; endsAt: string } | null) => (p ? ids[pieces.indexOf(p)]! : null);
  return { ok: true, before: at(r.before), part: at(r.part)!, after: at(r.after) };
}
