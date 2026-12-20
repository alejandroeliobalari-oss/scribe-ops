/** Owned by workstream: AI assistant: LDA, inbox and Review Queue. Tasks CRUD. */
import { Hono } from "hono";
import { rememberDeleted } from "../admin/restore";
import { setActivity } from "../activity/middleware";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { allowed, ChangeRequestInput, TaskInput, TaskUpdate, clock12, seesAllDivisions, type TaskView } from "@scribe-ops/shared";
import type { Context } from "hono";
import { requireAdmin } from "../auth/session";
import { assertShift, providerScope } from "../auth/scope";
import { db, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv, Bindings } from "../env";
import { createTask } from "../assistant/apply";
import { SENIOR_MANAGERS, notify } from "../notifications/notify";
import { recordMentions } from "../manager-ai/mentions";

const t = schema.tasks;

/** Ensures linked scribe/provider/shift ids belong to this org. */
async function checkLinks(env: Bindings, orgId: string, input: { scribeId?: string | null; providerId?: string | null; shiftId?: string | null }) {
  const d = db(env.DB);
  const checks: [string | null | undefined, typeof schema.scribes | typeof schema.providers | typeof schema.shifts][] = [
    [input.scribeId, schema.scribes],
    [input.providerId, schema.providers],
    [input.shiftId, schema.shifts],
  ];
  for (const [id, table] of checks) {
    if (!id) continue;
    const row = await d.select({ id: table.id }).from(table).where(and(eq(table.id, id), eq(table.orgId, orgId))).get();
    if (!row) return false;
  }
  return true;
}

type TaskRow = typeof t.$inferSelect;

/** Roles a senior role can give a Task to (Ale, 2026-12-18: chiefs, and the Senior Chief). */
const ASSIGNABLE_ROLES = ["chief_scribe", "senior_chief"] as const;

/** The assignee's name if they're an active Chief Scribe or Senior Chief in this org. */
async function assignee(env: Bindings, orgId: string, userId: string): Promise<string | null> {
  const u = await db(env.DB)
    .select({ name: schema.users.name })
    .from(schema.users)
    .where(and(eq(schema.users.id, userId), eq(schema.users.orgId, orgId), inArray(schema.users.role, [...ASSIGNABLE_ROLES]), isNull(schema.users.removedAt)))
    .get();
  return u?.name ?? null;
}

/** "Due Fri, Dec 18 at 3:00 PM" for a notification, or "" with no deadline. */
function dueText(row: Pick<TaskRow, "dueDate" | "dueTime">): string {
  if (!row.dueDate) return "";
  const d = new Date(`${row.dueDate}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return ` Due ${d}${row.dueTime ? ` at ${clock12(row.dueTime)}` : ""}.`;
}

/** Tell a manager a Task was assigned to them. */
function tellAssignee(c: Context<AppEnv>, row: TaskRow) {
  if (!row.assignedTo || row.assignedTo === c.var.user.userId) return Promise.resolve(0);
  return notify(c.env, {
    orgId: row.orgId,
    to: { userIds: [row.assignedTo] },
    kind: "task_assigned",
    title: `${c.var.user.name} gave you a task`,
    body: `${row.title}.${dueText(row)}`.replace("..", "."),
    link: `/tasks?task=${row.id}`,
    dedupeKey: `task_assigned:${row.id}:${row.assignedTo}`,
  });
}

/**
 * Which Tasks a manager sees (docs/adr/0011). Senior roles see all. A Chief Scribe sees the
 * Tasks they created, and Tasks linked to a Shift (or, with no Shift, a Provider) in their Divisions.
 */
export async function visibleTo(c: Context<AppEnv>, rows: TaskRow[]): Promise<TaskRow[]> {
  const scope = await providerScope(c);
  if (scope === "all") return rows;
  const mine = new Set(scope);
  const d = db(c.env.DB);
  const shiftIds = [...new Set(rows.flatMap((r) => (r.shiftId ? [r.shiftId] : [])))];
  const shiftProvider = new Map(
    (shiftIds.length
      ? await d.select({ id: schema.shifts.id, providerId: schema.shifts.providerId }).from(schema.shifts).where(inArray(schema.shifts.id, shiftIds))
      : []
    ).map((r) => [r.id, r.providerId]),
  );
  const me = c.var.user.userId;
  // A Task a chief was @mentioned in (COM5, docs/adr/0031) is theirs to see too.
  const ids = rows.map((r) => r.id);
  const mentioned = new Set<string>();
  for (let i = 0; i < ids.length; i += 80) {
    const m = await d
      .select({ id: schema.mentions.entityId })
      .from(schema.mentions)
      .where(and(eq(schema.mentions.userId, me), eq(schema.mentions.where, "task"), inArray(schema.mentions.entityId, ids.slice(i, i + 80))));
    for (const r of m) mentioned.add(r.id);
  }
  return rows.filter((r) => {
    if (r.createdBy === me || r.assignedTo === me || mentioned.has(r.id)) return true;
    if (r.shiftId) return mine.has(shiftProvider.get(r.shiftId) ?? "");
    if (r.providerId) return mine.has(r.providerId);
    return false;
  });
}

/** The Task if this manager may change it: visible to them, and a Change Request only by a senior role or its author. */
async function editable(c: Context<AppEnv>, id: string): Promise<TaskRow | null> {
  const row = await db(c.env.DB).select().from(t).where(and(eq(t.id, id), eq(t.orgId, c.var.user.orgId))).get();
  if (!row) return null;
  const [seen] = await visibleTo(c, [row]);
  if (!seen) return null;
  if (row.source === "change_request" && c.var.user.divisionIds !== null && row.createdBy !== c.var.user.userId) return null;
  return row;
}

/** Mention a manager in a Task (COM5): the mentioned manager is told and can see the Task from then on. */
function mentionInTask(c: Context<AppEnv>, taskId: string, text: string) {
  const u = c.var.user;
  return recordMentions(c.env, {
    orgId: u.orgId,
    by: { userId: u.userId, name: u.name },
    where: "task",
    entityId: taskId,
    sourceId: taskId,
    text,
    link: `/tasks?task=${taskId}`,
    place: `a Task: ${text.split("\n")[0]!.slice(0, 80)}`,
  });
}

export const taskRoutes = new Hono<AppEnv>()
  .get("/", requireAdmin(), async (c) => {
    const status = z.enum(["open", "done", "dismissed"]).default("open").parse(c.req.query("status") ?? undefined);
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const rows = await d
      .select()
      .from(t)
      .where(and(eq(t.orgId, orgId), eq(t.status, status)))
      .orderBy(status === "open" ? asc(t.dueDate) : desc(t.completedAt), desc(t.createdAt))
      .limit(500)
      .then((all) => visibleTo(c, all));
    const scribeIds = [...new Set(rows.flatMap((r) => (r.scribeId ? [r.scribeId] : [])))];
    const providerIds = [...new Set(rows.flatMap((r) => (r.providerId ? [r.providerId] : [])))];
    const scribes = scribeIds.length
      ? await d.select({ id: schema.scribes.id, name: schema.scribes.name }).from(schema.scribes).where(inArray(schema.scribes.id, scribeIds))
      : [];
    const providers = providerIds.length
      ? await d.select({ id: schema.providers.id, name: schema.providers.name }).from(schema.providers).where(inArray(schema.providers.id, providerIds))
      : [];
    const authorIds = [...new Set(rows.flatMap((r) => [r.createdBy, r.assignedTo, r.assignedBy, r.deadlineMovedBy].filter((x): x is string => !!x)))];
    const authors = authorIds.length
      ? await d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, authorIds))
      : [];
    const chatIds = [...new Set(rows.flatMap((r) => (r.chatMessageId ? [r.chatMessageId] : [])))];
    const chats = new Map(
      (chatIds.length ? await d.select({ id: schema.chatMessages.id, channelId: schema.chatMessages.channelId }).from(schema.chatMessages).where(inArray(schema.chatMessages.id, chatIds.slice(0, 90))) : []).map((m) => [m.id, m.channelId]),
    );
    const sn = new Map(scribes.map((s) => [s.id, s.name]));
    const pn = new Map(providers.map((p) => [p.id, p.name]));
    const un = new Map(authors.map((u) => [u.id, u.name]));
    // Open tasks: dated ones first (soonest first), undated after.
    const sorted = status === "open" ? [...rows.filter((r) => r.dueDate), ...rows.filter((r) => !r.dueDate)] : rows;
    const body: TaskView[] = sorted.map((r) => ({
      ...r,
      details: r.details ?? undefined,
      scribeName: r.scribeId ? sn.get(r.scribeId) ?? null : null,
      providerName: r.providerId ? pn.get(r.providerId) ?? null : null,
      createdByName: r.createdBy ? un.get(r.createdBy) ?? null : null,
      assignedToName: r.assignedTo ? un.get(r.assignedTo) ?? null : null,
      assignedByName: r.assignedBy ? un.get(r.assignedBy) ?? null : null,
      deadlineMovedByName: r.deadlineMovedBy ? un.get(r.deadlineMovedBy) ?? null : null,
      chatChannelId: r.chatMessageId ? chats.get(r.chatMessageId) ?? null : null,
    }));
    return c.json(body);
  })
  .post("/", requireAdmin(), async (c) => {
    const input = TaskInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    if (!(await checkLinks(c.env, orgId, input))) return c.json({ error: "invalid_link" }, 400);
    if (input.shiftId) await assertShift(c, input.shiftId);
    // Only roles with Give tasks to others (senior roles by default, Ale 2026-12-18) give Tasks to others.
    let assignment: { assignedTo: string; assignedBy: string } | null = null;
    if (input.assignedTo && input.assignedTo !== c.var.user.userId) {
      if (!allowed(c.var.user, "assign_tasks")) return c.json({ error: "forbidden" }, 403);
      if (!(await assignee(c.env, orgId, input.assignedTo))) return c.json({ error: "invalid_assignee" }, 400);
      assignment = { assignedTo: input.assignedTo, assignedBy: c.var.user.userId };
    }
    const row = await createTask(c.env, orgId, input, "manual", null, c.var.user.userId, assignment);
    // Name the new Task in the Activity Log, so "changed since you last looked" can mark it (docs/adr/0044).
    setActivity(c, { entityId: row.id });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id: row.id, op: "create" }));
    c.executionCtx.waitUntil(tellAssignee(c, row));
    c.executionCtx.waitUntil(mentionInTask(c, row.id, `${row.title}\n${row.details ?? ""}`));
    return c.json(row, 201);
  })
  /**
   * Change Request: a manager without edit_directory (a Chief Scribe) asks for a change to
   * a Site, Provider or Scribe. Becomes an open Task for the senior roles.
   */
  .post("/change-requests", requireAdmin(), async (c) => {
    const input = ChangeRequestInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    if (!(await checkLinks(c.env, orgId, input))) return c.json({ error: "invalid_link" }, 400);
    const name = async (table: typeof schema.providers | typeof schema.scribes | typeof schema.sites, id?: string | null) =>
      id ? (await d.select({ name: table.name }).from(table).where(and(eq(table.id, id), eq(table.orgId, orgId))).get())?.name : undefined;
    const site = input.siteId ? await name(schema.sites, input.siteId) : undefined;
    if (input.siteId && !site) return c.json({ error: "invalid_link" }, 400);
    const subject =
      input.about === "provider" ? await name(schema.providers, input.providerId)
      : input.about === "scribe" ? await name(schema.scribes, input.scribeId)
      : input.about === "site" ? site
      : undefined;
    const firstLine = input.details.split("\n")[0]!.slice(0, 80);
    const row = await createTask(
      c.env,
      orgId,
      {
        title: (subject ? `Update ${subject}: ${firstLine}` : `Change request: ${firstLine}`).slice(0, 140),
        details: [site && input.about !== "site" ? `Site: ${site}` : null, input.details].filter(Boolean).join("\n"),
        providerId: input.about === "provider" ? input.providerId ?? null : null,
        scribeId: input.about === "scribe" ? input.scribeId ?? null : null,
      },
      "change_request",
      null,
      c.var.user.userId,
    );
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id: row.id, op: "create" }));
    c.executionCtx.waitUntil(
      notify(c.env, {
        orgId,
        to: SENIOR_MANAGERS,
        kind: "change_requested",
        title: `${c.var.user.name} suggested a change`,
        body: row.title,
        link: "/tasks",
        dedupeKey: `change_requested:${row.id}`,
        exceptUserId: c.var.user.userId,
      }),
    );
    return c.json(row, 201);
  })
  .patch("/:id", requireAdmin(), async (c) => {
    const input = TaskUpdate.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const before = await editable(c, id);
    if (!before) return c.json({ error: "not_found" }, 404);
    if (!(await checkLinks(c.env, orgId, input))) return c.json({ error: "invalid_link" }, 400);
    if (input.shiftId) await assertShift(c, input.shiftId);
    const { assignedTo, deadlineReason, ...rest } = input;
    const set: Partial<typeof t.$inferInsert> = { ...rest };
    // No date, no time.
    if (input.dueDate === null) set.dueTime = null;
    // Someone given a Task moves its deadline: they say why, and whoever assigned it is told (Ale, 2026-12-18).
    const me = c.var.user.userId;
    const nextDate = input.dueDate !== undefined ? input.dueDate : before.dueDate;
    const nextTime = input.dueDate === null ? null : input.dueTime !== undefined ? input.dueTime : before.dueTime;
    const deadlineMoved = nextDate !== before.dueDate || (nextTime ?? null) !== (before.dueTime ?? null);
    const owesReason = deadlineMoved && !!before.assignedBy && before.assignedTo === me && before.assignedBy !== me;
    if (owesReason) {
      if (!deadlineReason) return c.json({ error: "reason_required" }, 400);
      set.deadlineReason = deadlineReason;
      set.deadlineMovedBy = me;
      set.deadlineMovedAt = nowIso();
    } else if (deadlineMoved && allowed(c.var.user, "assign_tasks")) {
      // A senior role setting the deadline themselves clears the last reason.
      set.deadlineReason = null;
      set.deadlineMovedBy = null;
      set.deadlineMovedAt = null;
    }
    // Assigning, reassigning or taking back: senior roles only.
    const reassigned = assignedTo !== undefined && assignedTo !== before.assignedTo;
    if (reassigned) {
      if (!allowed(c.var.user, "assign_tasks")) return c.json({ error: "forbidden" }, 403);
      if (assignedTo && !(await assignee(c.env, orgId, assignedTo))) return c.json({ error: "invalid_assignee" }, 400);
      set.assignedTo = assignedTo ?? null;
      set.assignedBy = assignedTo ? c.var.user.userId : null;
    }
    if (input.status) set.completedAt = input.status === "open" ? null : nowIso();
    // Done or dismissed, an AI-made Task has been looked at.
    if (input.status && input.status !== "open") set.aiReview = false;
    const res = await db(c.env.DB).update(t).set(set).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning();
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id, op: "update" }));
    if (reassigned) c.executionCtx.waitUntil(tellAssignee(c, res[0]));
    if (owesReason && before.assignedBy) {
      const was = before.dueDate ? dueText(before).replace(" Due ", "").replace(/\.$/, "") : "no deadline";
      const now = res[0].dueDate ? dueText(res[0]).replace(" Due ", "").replace(/\.$/, "") : "no deadline";
      c.executionCtx.waitUntil(
        notify(c.env, {
          orgId,
          to: { userIds: [before.assignedBy] },
          kind: "task_deadline_moved",
          title: `${c.var.user.name} moved a task's deadline`,
          body: `${res[0].title}: ${was} → ${now}. Reason: ${deadlineReason}`,
          link: `/tasks?task=${id}`,
          dedupeKey: `task_deadline_moved:${id}:${res[0].deadlineMovedAt}`,
        }),
      );
    }
    // Someone newly @mentioned in an edit is told; people already mentioned aren't told again.
    if (input.title !== undefined || input.details !== undefined) c.executionCtx.waitUntil(mentionInTask(c, id, `${res[0].title}\n${res[0].details ?? ""}`));
    return c.json(res[0]);
  })
  .delete("/:id", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    if (!(await editable(c, id))) return c.json({ error: "not_found" }, 404);
    // Kept for Restore deleted records (ADM9, workstream 8).
    const snapshot = await db(c.env.DB).select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
    if (snapshot) await rememberDeleted(c, "task", id, snapshot.title, { row: snapshot });
    const res = await db(c.env.DB).delete(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning({ id: t.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id, op: "delete" }));
    return c.body(null, 204);
  });
