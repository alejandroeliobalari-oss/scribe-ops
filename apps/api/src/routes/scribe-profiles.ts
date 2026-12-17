/**
 * Scribe profiles and Scribe Change Requests (docs/adr/0023), behind the scribe_profiles flag.
 * Mounted at /api/scribe-profiles:
 *   GET    /:id                          everything on file about a Scribe, plus whether I may edit them
 *   GET    /change-requests?box=inbox|sent|all&scribeId=
 *   POST   /change-requests              { scribeId, changes, note } for a Scribe I can't edit
 *   POST   /change-requests/:id/approve  { note? } applies the changes (the Scribe's Divisions' Chief Scribes, or senior roles)
 *   POST   /change-requests/:id/decline  { note? }
 *   DELETE /change-requests/:id          withdraw my own pending request
 * Scribe edits themselves still go through /api/directory/scribes (which now lets a Chief Scribe
 * edit the Scribes of their Divisions when the flag is on).
 */
import { Hono } from "hono";
import { z } from "zod";
import { patientSafe, ScribeChangeDecision, ScribeChangeRequestInput } from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import { requireFlag } from "../ops/flags";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";
import { visibleScribeIds } from "../clients/wall";
import { createChangeRequest, decideChangeRequest, listChangeRequests, mayEditScribe, scribeProfile, withdrawChangeRequest } from "../scribe-profiles/service";
import { db } from "../db/client";
import { divisionIdsOf, loadScribe } from "../scribe-profiles/service";

const RequestBody = ScribeChangeRequestInput.extend({ note: patientSafe(z.string().trim().max(1000)).default("") });
const DecisionBody = ScribeChangeDecision.extend({ note: patientSafe(z.string().trim().max(1000)).default("") });
const Box = z.enum(["inbox", "sent", "all"]).default("inbox");

export const scribeProfileRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin(), requireFlag("scribe_profiles"))
  .get("/change-requests", async (c) => {
    const box = Box.parse(c.req.query("box") ?? undefined);
    const scribeId = c.req.query("scribeId") || undefined;
    return c.json(await listChangeRequests(c.env, c.var.user, { box, scribeId }));
  })
  .post("/change-requests", async (c) => {
    const input = RequestBody.parse(await c.req.json());
    const row = await loadScribe(db(c.env.DB), c.var.user.orgId, input.scribeId);
    if (!row) return c.json({ error: "not_found" }, 404);
    // Someone who can edit the Scribe just edits them.
    if (await mayEditScribe(c, await divisionIdsOf(db(c.env.DB), row.id))) return c.json({ error: "can_edit", message: "You can change this scribe directly." }, 409);
    const res = await createChangeRequest(c.env, c.var.user, input);
    if (!res.ok) return c.json({ error: res.error, ...(res.message ? { message: res.message } : {}) }, res.status);
    setActivity(c, { entityId: input.scribeId, summary: `Asked to change ${row.name}` });
    return c.json(res.request, 201);
  })
  .post("/change-requests/:id/approve", async (c) => {
    const { note } = DecisionBody.parse(await c.req.json().catch(() => ({})));
    const res = await decideChangeRequest(c.env, c.var.user, c.req.param("id"), true, note);
    if (!res.ok) return c.json({ error: res.error }, res.status);
    setActivity(c, { entityId: res.request.scribeId, summary: `Approved a change to ${res.request.scribeName}` });
    return c.json(res.request);
  })
  .post("/change-requests/:id/decline", async (c) => {
    const { note } = DecisionBody.parse(await c.req.json().catch(() => ({})));
    const res = await decideChangeRequest(c.env, c.var.user, c.req.param("id"), false, note);
    if (!res.ok) return c.json({ error: res.error }, res.status);
    setActivity(c, { entityId: res.request.scribeId, summary: `Declined a change to ${res.request.scribeName}` });
    return c.json(res.request);
  })
  .delete("/change-requests/:id", async (c) => {
    const ok = await withdrawChangeRequest(c.env, c.var.user, c.req.param("id"));
    return ok ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  })
  .get("/:id", async (c) => {
    const seen = await visibleScribeIds(db(c.env.DB), c.var.user); // the client wall (docs/adr/0035)
    if (seen !== "all" && !seen.has(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    const p = await scribeProfile(c, c.req.param("id"));
    return p ? c.json(p) : c.json({ error: "not_found" }, 404);
  });
