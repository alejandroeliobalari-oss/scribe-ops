/**
 * Owned by workstream 1 (platform). Settings > Features. Mounted at /api/flags:
 *   GET  /                 every flag with its org and Division choices (settings permission)
 *   PUT  /:key             { divisionId: string | null, enabled: boolean | null }  null enabled = back to default
 */
import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { FEATURE_FLAGS, FeatureFlagKey, flagDef, FlagOverrideInput, type FeatureFlagState } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { setActivity } from "../activity/middleware";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { loadFlagOverrides } from "../ops/flags";
import type { AppEnv } from "../env";

const { featureFlags: ff, divisions } = schema;

export const flagRoutes = new Hono<AppEnv>()
  .use("*", requireManager("settings"))
  .get("/", async (c) => {
    const overrides = await loadFlagOverrides(c.env, c.var.user.orgId);
    const out: FeatureFlagState[] = FEATURE_FLAGS.map((f) => ({
      key: f.key,
      label: f.label,
      description: f.description,
      audience: f.audience,
      orgOnly: "orgOnly" in f ? !!f.orgOnly : false,
      defaultOn: f.defaultOn,
      org: overrides.find((o) => o.flag === f.key && o.divisionId === null)?.enabled ?? null,
      divisions: overrides.filter((o) => o.flag === f.key && o.divisionId !== null).map((o) => ({ divisionId: o.divisionId!, enabled: o.enabled })),
    }));
    return c.json(out);
  })
  .put("/:key", async (c) => {
    const key = FeatureFlagKey.parse(c.req.param("key"));
    const input = FlagOverrideInput.parse(await c.req.json());
    if (input.divisionId && flagDef(key)?.orgOnly) return c.json({ error: "org_only" }, 400);
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    let divisionName = "";
    if (input.divisionId) {
      const div = await d.select({ name: divisions.name }).from(divisions).where(and(eq(divisions.id, input.divisionId), eq(divisions.orgId, orgId))).get();
      if (!div) return c.json({ error: "not_found" }, 404);
      divisionName = div.name;
    }
    const divisionId = input.divisionId ?? "";
    const where = and(eq(ff.orgId, orgId), eq(ff.flag, key), eq(ff.divisionId, divisionId));
    if (input.enabled === null) {
      await d.delete(ff).where(where);
    } else {
      const set = { enabled: input.enabled, updatedBy: userId, updatedAt: new Date().toISOString() };
      await d.insert(ff).values({ orgId, flag: key, divisionId, ...set }).onConflictDoUpdate({ target: [ff.orgId, ff.flag, ff.divisionId], set });
    }
    const label = FEATURE_FLAGS.find((f) => f.key === key)?.label ?? key;
    const state = input.enabled === null ? "back to default" : input.enabled ? "on" : "off";
    setActivity(c, { entityType: "settings", entityId: null, summary: `Turned ${label} ${state}${divisionName ? ` for ${divisionName}` : ""}`, subject: null });
    // Everyone's /api/me changes, so tell every device.
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "feature_flag", id: key, op: "update" }));
    return c.json({ ok: true });
  });
