/**
 * Overtime approval (TIM4, docs/adr/0018). When a Shift gets a Scribe and that crosses an
 * overtime limit, a senior role is asked to approve. A senior role's own assignment is approved
 * at once; denying takes the Scribe off the Shift, which reopens it. Portal pickups only warn
 * (a manager approves those already), so this listens to shift.scribe_changed only.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { resolveFlag, seesAllDivisions, type OvertimeApprovalView } from "@scribe-ops/shared";
import { subscribe } from "../events/bus";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { loadFlagOverrides } from "../ops/flags";
import { warningsFor } from "../shifts/warnings";
import { shiftLabel } from "../activity/record";
import { notify, SENIOR_MANAGERS } from "../notifications/notify";
import { emitLive } from "../live/hub";

const oa = schema.overtimeApprovals;

/** The flag can be on for one Division first: use the Shift's Provider's Division. */
async function flagOnForShift(env: Bindings, orgId: string, shiftId: string): Promise<boolean> {
  const row = await db(env.DB)
    .select({ divisionId: schema.providers.divisionId })
    .from(schema.shifts)
    .innerJoin(schema.providers, eq(schema.providers.id, schema.shifts.providerId))
    .where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, orgId)))
    .get();
  return resolveFlag("overtime_approval", await loadFlagOverrides(env, orgId), row?.divisionId ? [row.divisionId] : []);
}

export async function checkOvertime(env: Bindings, orgId: string, shiftId: string, scribeId: string, actorUserId?: string): Promise<void> {
  if (!(await flagOnForShift(env, orgId, shiftId))) return;
  const d = db(env.DB);
  const shift = await d.select({ draft: schema.shifts.draft, startsAt: schema.shifts.startsAt }).from(schema.shifts).where(eq(schema.shifts.id, shiftId)).get();
  if (!shift || Date.parse(shift.startsAt) < Date.now()) return;
  const overtime = (await warningsFor(env, orgId, scribeId, shiftId)).filter((w) => w.kind === "overtime_week" || w.kind === "overtime_day");
  if (!overtime.length) return;
  const actor = actorUserId
    ? await d.select({ role: schema.users.role }).from(schema.users).where(and(eq(schema.users.id, actorUserId), eq(schema.users.orgId, orgId))).get()
    : undefined;
  const senior = !!actor && seesAllDivisions(actor.role);
  const reason = overtime.map((w) => w.message).join("; ");
  const id = newId("ota");
  const inserted = await d
    .insert(oa)
    .values({
      id,
      orgId,
      shiftId,
      scribeId,
      reason,
      status: senior ? "approved" : "pending",
      requestedBy: actorUserId ?? null,
      decidedBy: senior ? actorUserId! : null,
      decidedAt: senior ? nowIso() : null,
    })
    .onConflictDoNothing()
    .returning({ id: oa.id });
  if (!inserted.length || senior) return;
  await emitLive(env, orgId, { entity: "shift", id: shiftId, op: "update" });
  const label = (await shiftLabel(d, orgId, shiftId)) ?? "a shift";
  await notify(env, {
    orgId,
    to: SENIOR_MANAGERS,
    kind: "overtime_warning",
    title: "Overtime needs your approval",
    body: `${label}: ${reason}`,
    link: "/attendance?tab=overtime",
    dedupeKey: `overtime:${id}`,
    exceptUserId: actorUserId,
    actions: [
      { action: "approve", title: "Approve", path: `/api/attendance/overtime/${id}/approve` },
      { action: "deny", title: "Deny", path: `/api/attendance/overtime/${id}/deny` },
    ],
  });
}

subscribe("shift.scribe_changed", async (e, { env, orgId }) => {
  if (e.fromScribeId) {
    // The Scribe came off the Shift: their pending approval no longer applies.
    await db(env.DB).delete(oa).where(and(eq(oa.orgId, orgId), eq(oa.shiftId, e.shiftId), eq(oa.scribeId, e.fromScribeId), eq(oa.status, "pending")));
  }
  if (e.toScribeId) await checkOvertime(env, orgId, e.shiftId, e.toScribeId, e.actorUserId);
});

export async function listOvertime(d: DB, orgId: string, status?: "pending"): Promise<OvertimeApprovalView[]> {
  const rows = await d
    .select({
      a: oa,
      scribeName: schema.scribes.name,
      startsAt: schema.shifts.startsAt,
    })
    .from(oa)
    .innerJoin(schema.scribes, eq(schema.scribes.id, oa.scribeId))
    .innerJoin(schema.shifts, eq(schema.shifts.id, oa.shiftId))
    .where(and(eq(oa.orgId, orgId), status ? eq(oa.status, status) : undefined))
    .orderBy(desc(oa.createdAt))
    .limit(200);
  const userIds = [...new Set(rows.flatMap((r) => [r.a.requestedBy, r.a.decidedBy]).filter((x): x is string => !!x))];
  const names = new Map(
    userIds.length ? (await d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, userIds))).map((u) => [u.id, u.name]) : [],
  );
  const out: OvertimeApprovalView[] = [];
  for (const r of rows) {
    out.push({
      id: r.a.id,
      shiftId: r.a.shiftId,
      scribeId: r.a.scribeId,
      scribeName: r.scribeName,
      shiftLabel: ((await shiftLabel(d, orgId, r.a.shiftId)) ?? "").replace(/ · [^·]+$/, ""),
      startsAt: r.startsAt,
      reason: r.a.reason,
      status: r.a.status,
      requestedByName: r.a.requestedBy ? (names.get(r.a.requestedBy) ?? null) : null,
      decidedByName: r.a.decidedBy ? (names.get(r.a.decidedBy) ?? null) : null,
      decidedAt: r.a.decidedAt,
      createdAt: r.a.createdAt,
    });
  }
  return out;
}

/** Pending Overtime Approvals by Shift id, for showing "waiting for approval" on the calendar. */
export async function pendingOvertimeShiftIds(d: DB, orgId: string): Promise<string[]> {
  const rows = await d.select({ shiftId: oa.shiftId }).from(oa).where(and(eq(oa.orgId, orgId), eq(oa.status, "pending")));
  return rows.map((r) => r.shiftId);
}
