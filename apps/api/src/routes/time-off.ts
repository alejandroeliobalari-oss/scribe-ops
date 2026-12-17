/**
 * Time Off Requests, the managers' side (docs/adr/0012). Scribes ask from the portal
 * (routes/portal.ts). Chief Scribes see requests touching their Divisions' Providers.
 *
 * Mounted at /api/time-off:
 *   GET    /                 current and upcoming requests (?all=1 includes past ones)
 *   POST   /:id/deny         deny a request still finding coverage; the Scribe keeps the Shifts nobody took
 */
import { Hono } from "hono";
import { db } from "../db/client";
import { requireAdmin } from "../auth/session";
import { providerScope } from "../auth/scope";
import { dateIn } from "../assistant/util";
import { setActivity } from "../activity/middleware";
import { notify } from "../notifications/notify";
import { closeTimeOff, listTimeOff } from "../time-off/service";
import type { AppEnv } from "../env";

export const timeOffRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())
  .get("/", async (c) => {
    const d = db(c.env.DB);
    const since = c.req.query("all") ? undefined : dateIn(new Date());
    const rows = await listTimeOff(d, c.var.user.orgId, { since });
    const scope = await providerScope(c);
    if (scope === "all") return c.json(rows);
    return c.json(rows.filter((r) => r.shifts.some((s) => scope.includes(s.providerId))));
  })
  .post("/:id/deny", async (c) => {
    const id = c.req.param("id");
    const { orgId } = c.var.user;
    const [row] = await listTimeOff(db(c.env.DB), orgId, { ids: [id] });
    if (!row) return c.json({ error: "not_found" }, 404);
    const scope = await providerScope(c);
    if (scope !== "all" && !row.shifts.some((s) => scope.includes(s.providerId))) {
      return c.json({ error: "not_found" }, 404);
    }
    const res = await closeTimeOff(c.env, (p) => c.executionCtx.waitUntil(p), orgId, id, "denied");
    if (!res) return c.json({ error: "not_pending" }, 409);
    setActivity(c, { entityId: id });
    const range = row.startDate === row.endDate ? row.startDate : `${row.startDate} to ${row.endDate}`;
    c.executionCtx.waitUntil(
      notify(c.env, {
        orgId,
        to: { scribeIds: [row.scribeId] },
        kind: "time_off_denied",
        title: `Your time off ${range} was not approved`,
        body: res.released.length ? "The shifts nobody picked up are back on your schedule." : null,
        link: "/time-off",
        dedupeKey: `tor-denied:${id}`,
      }),
    );
    return c.body(null, 204);
  });
