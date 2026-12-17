/**
 * Auto-close linked Tasks (AI5, docs/adr/0022). Every 5 minutes, open Tasks about a Shift
 * are closed when that Shift was filled or cancelled after the Task was made, or the scribe's
 * drop or pickup request for it was decided. The Task gets a line saying why; reopening it
 * is one click on Tasks. Change Requests (docs/adr/0011) are never closed this way.
 */
import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { emitLive } from "../live/hub";
import { orgFlagOn } from "../ops/flags";

export interface LinkedTask {
  createdAt: string;
  scribeId: string | null;
}
export interface LinkedShift {
  status: "assigned" | "open" | "cancelled";
  filledAt: string | null;
  scribeName: string | null;
}
export interface LinkedRequest {
  kind: "drop" | "pickup";
  scribeId: string;
  status: string;
  createdAt: string;
}

/** Why the Task is done now, or null to leave it open. */
export function closeReason(task: LinkedTask, shift: LinkedShift | undefined, requests: LinkedRequest[]): string | null {
  if (!shift || shift.status === "cancelled") return "the shift was cancelled or deleted";
  if (shift.status === "assigned" && shift.filledAt && shift.filledAt > task.createdAt) return `the shift was filled${shift.scribeName ? ` by ${shift.scribeName}` : ""}`;
  const decided = requests.find(
    (r) => r.status !== "pending" && r.createdAt >= task.createdAt && (!task.scribeId || r.scribeId === task.scribeId),
  );
  if (decided) return `the ${decided.kind === "drop" ? "drop" : "pickup"} request was ${decided.status}`;
  return null;
}

const CHUNK = 80;

export async function runAutoCloseTasks(env: Bindings, orgId: string): Promise<number> {
  if (!(await orgFlagOn(env, orgId, "auto_close_tasks"))) return 0;
  const d = db(env.DB);
  const tk = schema.tasks;
  const open = await d
    .select({ id: tk.id, details: tk.details, createdAt: tk.createdAt, scribeId: tk.scribeId, shiftId: tk.shiftId })
    .from(tk)
    .where(and(eq(tk.orgId, orgId), eq(tk.status, "open"), isNotNull(tk.shiftId), ne(tk.source, "change_request")))
    .limit(400);
  let closed = 0;
  for (let i = 0; i < open.length; i += CHUNK) {
    const part = open.slice(i, i + CHUNK);
    const ids = [...new Set(part.map((t) => t.shiftId!))];
    const sh = schema.shifts;
    const [shifts, drops, pickups] = await Promise.all([
      d
        .select({ id: sh.id, status: sh.status, filledAt: sh.filledAt, scribeName: schema.scribes.name })
        .from(sh)
        .leftJoin(schema.scribes, eq(schema.scribes.id, sh.scribeId))
        .where(and(eq(sh.orgId, orgId), inArray(sh.id, ids))),
      d
        .select({ shiftId: schema.dropRequests.shiftId, scribeId: schema.dropRequests.scribeId, status: schema.dropRequests.status, createdAt: schema.dropRequests.createdAt })
        .from(schema.dropRequests)
        .where(and(eq(schema.dropRequests.orgId, orgId), inArray(schema.dropRequests.shiftId, ids))),
      d
        .select({ shiftId: schema.shiftRequests.shiftId, scribeId: schema.shiftRequests.scribeId, status: schema.shiftRequests.status, createdAt: schema.shiftRequests.createdAt })
        .from(schema.shiftRequests)
        .where(and(eq(schema.shiftRequests.orgId, orgId), inArray(schema.shiftRequests.shiftId, ids))),
    ]);
    const byShift = new Map(shifts.map((s) => [s.id, s]));
    const reqs = [...drops.map((r) => ({ ...r, kind: "drop" as const })), ...pickups.map((r) => ({ ...r, kind: "pickup" as const }))];
    for (const t of part) {
      const why = closeReason(t, byShift.get(t.shiftId!), reqs.filter((r) => r.shiftId === t.shiftId));
      if (!why) continue;
      const note = `Closed automatically: ${why}.`;
      const res = await d
        .update(tk)
        .set({ status: "done", completedAt: nowIso(), details: t.details ? `${t.details}\n\n${note}` : note })
        .where(and(eq(tk.id, t.id), eq(tk.status, "open")))
        .returning({ id: tk.id });
      if (!res[0]) continue;
      closed++;
      await d.insert(schema.automationLog).values({ id: newId("aut"), orgId, kind: "task_auto_closed", subjectId: t.id });
      await emitLive(env, orgId, { entity: "task", id: t.id, op: "update" });
    }
  }
  return closed;
}
