/**
 * Owned by workstream 2: Humanity cutover and data export.
 * Mounted at /api/import (senior roles: edit_directory):
 *   POST /humanity/preview   dry run: what an import would do (writes nothing)
 *   POST /humanity           import Employees or Shifts from a Humanity CSV export
 *   POST /parallel-check     compare a Humanity Shifts export with Roster for a date range (read-only)
 *   GET  /duplicates         Scribes, Providers and Sites that look entered twice
 */
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { HumanityImportInput, ParallelCheckInput, findDuplicates, type DuplicateReport } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { providerFilter } from "../auth/scope";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { applyWrites, planImport, todayIn } from "../import/humanity";
import { parallelCheck } from "../import/parallel";
import type { AppEnv } from "../env";

export const importRoutes = new Hono<AppEnv>()
  .use("*", requireManager("edit_directory"))
  .post("/humanity/preview", async (c) => {
    const input = HumanityImportInput.parse({ ...((await c.req.json()) as object), dryRun: true });
    const { plan } = await planImport(db(c.env.DB), c.var.user.orgId, input, todayIn(input.timezone));
    return c.json(plan);
  })
  .post("/humanity", async (c) => {
    const input = HumanityImportInput.parse({ ...((await c.req.json()) as object), dryRun: false });
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const { plan, writes } = await planImport(d, orgId, input, todayIn(input.timezone));
    const touched = await applyWrites(d, writes);
    for (const entity of touched) c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity, id: "*", op: "create" }));
    const n = input.kind === "employees" ? `${plan.counts.create} new and ${plan.counts.update} updated scribes` : `${plan.counts.create} shifts`;
    setActivity(c, { summary: `Imported ${n} from Humanity`, entityType: input.kind === "employees" ? "scribe" : "shift", entityId: null });
    return c.json(plan);
  })
  .post("/parallel-check", async (c) => {
    const input = ParallelCheckInput.parse(await c.req.json());
    if (input.from > input.to) return c.json({ error: "invalid_range" }, 400);
    const report = await parallelCheck(db(c.env.DB), c.var.user.orgId, input, await providerFilter(c, schema.providers.id));
    return c.json(report);
  })
  .get("/duplicates", async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const { scribes, providers, sites } = schema;
    const [s, p, si] = await Promise.all([
      d.select({ id: scribes.id, name: scribes.name, workEmail: scribes.workEmail, personalEmail: scribes.personalEmail, phone: scribes.phone }).from(scribes).where(eq(scribes.orgId, orgId)),
      d.select({ id: providers.id, name: providers.name, email: providers.email, phone: providers.phone }).from(providers).where(eq(providers.orgId, orgId)),
      d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId)),
    ]);
    const report: DuplicateReport = {
      scribes: findDuplicates(s.map((x) => ({ id: x.id, name: x.name, emails: [x.workEmail, x.personalEmail], phone: x.phone }))),
      providers: findDuplicates(p.map((x) => ({ id: x.id, name: x.name, emails: [x.email], phone: x.phone }))),
      sites: findDuplicates(si),
    };
    return c.json(report);
  });
