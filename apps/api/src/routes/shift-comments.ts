/**
 * Shift Comments (COM7): a short thread on a Shift between its managers and its Scribe, kept
 * with the Shift. No patient information (docs/adr/0004): text that looks like it is refused.
 *
 * Mounted at /api/shift-comments:
 *   GET    /:shiftId        the thread, oldest first
 *   POST   /:shiftId        { body }
 *   DELETE /comment/:id     delete my own comment
 *
 * Managers see Shifts in their Divisions; a Scribe only Shifts they are on.
 */
import { Hono, type Context } from "hono";
import { and, asc, eq } from "drizzle-orm";
import { isManager, ShiftCommentInput, type ShiftComment } from "@scribe-ops/shared";
import { requireUser } from "../auth/session";
import { assertShift } from "../auth/scope";
import { db, newId, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";
import { setActivity } from "../activity/middleware";
import { shiftLabel } from "../activity/record";
import { assertNoPatientInfo } from "../notifications/guard";
import { notify } from "../notifications/notify";
import { managersSeeingProvider, recordMentions } from "../manager-ai/mentions";

const sc = schema.shiftComments;
type C = Context<AppEnv>;

/** The Shift's Scribe, or null; 404s when the user may not see the Shift. */
async function access(c: C, shiftId: string): Promise<{ scribeId: string | null; providerId: string } | Response> {
  const u = c.var.user;
  const shift = await db(c.env.DB)
    .select({ scribeId: schema.shifts.scribeId, providerId: schema.shifts.providerId })
    .from(schema.shifts)
    .where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, u.orgId)))
    .get();
  if (!shift) return c.json({ error: "not_found" }, 404);
  if (isManager(u.role)) {
    await assertShift(c, shiftId);
    return shift;
  }
  if (!u.scribeId || shift.scribeId !== u.scribeId) return c.json({ error: "not_found" }, 404);
  return shift;
}

export const shiftCommentRoutes = new Hono<AppEnv>()
  .use("*", requireUser())
  .get("/:shiftId", async (c) => {
    const shiftId = c.req.param("shiftId");
    const ok = await access(c, shiftId);
    if (ok instanceof Response) return ok;
    const rows = await db(c.env.DB).select().from(sc).where(and(eq(sc.shiftId, shiftId), eq(sc.orgId, c.var.user.orgId))).orderBy(asc(sc.createdAt));
    const body: ShiftComment[] = rows.map((r) => ({
      id: r.id,
      shiftId: r.shiftId,
      authorName: r.authorName,
      authorRole: r.authorRole,
      mine: r.authorUserId === c.var.user.userId,
      body: r.body,
      createdAt: r.createdAt,
    }));
    return c.json(body);
  })
  .post("/:shiftId", async (c) => {
    const shiftId = c.req.param("shiftId");
    const ok = await access(c, shiftId);
    if (ok instanceof Response) return ok;
    const { body } = ShiftCommentInput.parse(await c.req.json());
    assertNoPatientInfo(body);
    const u = c.var.user;
    const authorRole = isManager(u.role) ? ("manager" as const) : ("scribe" as const);
    const row = { id: newId("scm"), orgId: u.orgId, shiftId, authorUserId: u.userId, authorName: u.name, authorRole, body };
    const d = db(c.env.DB);
    await d.insert(sc).values(row);
    setActivity(c, { entityType: "shift", entityId: shiftId, summary: "Commented on a shift" });
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "shift_comment", id: shiftId, op: "create" }));
    c.executionCtx.waitUntil(
      (async () => {
        const label = ((await shiftLabel(d, u.orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
        await notify(c.env, {
          orgId: u.orgId,
          // A Scribe's comment goes to the Shift's managers; a manager's to the Scribe on it.
          to: authorRole === "scribe" ? { managersOfShift: shiftId } : { scribeIds: ok.scribeId ? [ok.scribeId] : [] },
          kind: "shift_comment",
          title: `${u.name} commented on a shift`,
          body: `${label}: ${body.slice(0, 120)}`,
          link: authorRole === "scribe" ? `/?shift=${shiftId}` : `/?comments=${shiftId}`,
          dedupeKey: `comment:${row.id}`,
          exceptUserId: u.userId,
        });
        // Mention a manager (COM5, docs/adr/0031): "@Dana Lee" tells Dana, if Dana can see the Shift.
        await recordMentions(c.env, {
          orgId: u.orgId,
          by: { userId: u.userId, name: u.name },
          where: "shift_comment",
          entityId: shiftId,
          sourceId: row.id,
          text: body,
          link: `/?comments=${shiftId}`,
          place: `a comment on ${label || "a shift"}`,
          canSee: (ids) => managersSeeingProvider(d, u.orgId, ok.providerId, ids),
        });
      })(),
    );
    return c.json({ ...row, mine: true, createdAt: new Date().toISOString() }, 201);
  })
  .delete("/comment/:id", async (c) => {
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .delete(sc)
      .where(and(eq(sc.id, id), eq(sc.orgId, c.var.user.orgId), eq(sc.authorUserId, c.var.user.userId)))
      .returning({ shiftId: sc.shiftId });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityType: "shift", entityId: res[0].shiftId, summary: "Deleted a shift comment" });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "shift_comment", id: res[0].shiftId, op: "delete" }));
    return c.body(null, 204);
  });
