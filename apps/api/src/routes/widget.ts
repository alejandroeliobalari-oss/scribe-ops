/** Owned by workstream: Android and Mac wrappers + widget. GET /summary for the Android widget (bearer token auth). */
import { Hono } from "hono";
import { and, eq, gte, sql } from "drizzle-orm";
import { requireUser } from "../auth/session";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";
import { buildWidgetSummary } from "../widget/summary";

/** How far ahead the widget looks for Open Shifts. */
const HORIZON_DAYS = 60;

export const widgetRoutes = new Hono<AppEnv>().get("/summary", requireUser(), async (c) => {
  const user = c.var.user;
  const orgId = user.orgId;
  const d = db(c.env.DB);
  const now = new Date();
  // Shifts are stored as ISO strings; a day of margin either side covers every Site's "today".
  const from = new Date(now.getTime() - 86_400_000).toISOString();
  const until = new Date(now.getTime() + HORIZON_DAYS * 86_400_000).toISOString();
  const s = schema.shifts;

  const [shifts, sites, providers, requestCounts, drops, trainings] = await Promise.all([
    d
      .select({
        id: s.id,
        siteId: s.siteId,
        providerId: s.providerId,
        scribeId: s.scribeId,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        status: s.status,
        fillMode: s.fillMode,
      })
      .from(s)
      .where(and(eq(s.orgId, orgId), gte(s.endsAt, from), sql`${s.startsAt} < ${until}`)),
    d.select({ id: schema.sites.id, name: schema.sites.name, timezone: schema.sites.timezone }).from(schema.sites).where(eq(schema.sites.orgId, orgId)),
    d.select({ id: schema.providers.id, name: schema.providers.name }).from(schema.providers).where(eq(schema.providers.orgId, orgId)),
    user.role === "admin"
      ? d
          .select({ shiftId: schema.shiftRequests.shiftId, n: sql<number>`count(*)` })
          .from(schema.shiftRequests)
          .where(and(eq(schema.shiftRequests.orgId, orgId), eq(schema.shiftRequests.status, "pending")))
          .groupBy(schema.shiftRequests.shiftId)
      : Promise.resolve([]),
    user.role === "admin"
      ? d
          .select({ n: sql<number>`count(*)` })
          .from(schema.dropRequests)
          .where(and(eq(schema.dropRequests.orgId, orgId), eq(schema.dropRequests.status, "pending")))
      : Promise.resolve([{ n: 0 }]),
    user.scribeId
      ? d
          .select({ siteId: schema.siteTrainings.siteId })
          .from(schema.siteTrainings)
          .innerJoin(schema.sites, eq(schema.siteTrainings.siteId, schema.sites.id))
          .where(and(eq(schema.siteTrainings.scribeId, user.scribeId), eq(schema.sites.orgId, orgId)))
      : Promise.resolve([]),
  ]);

  const summary = buildWidgetSummary({
    role: user.role,
    now,
    shifts,
    sites: new Map(sites.map((x) => [x.id, { name: x.name, timezone: x.timezone }])),
    providers: new Map(providers.map((x) => [x.id, x.name])),
    pendingRequests: new Map(requestCounts.map((x) => [x.shiftId, Number(x.n)])),
    pendingDropRequests: Number(drops[0]?.n ?? 0),
    scribeId: user.scribeId,
    trainedSiteIds: new Set(trainings.map((x) => x.siteId)),
  });
  c.header("cache-control", "no-store");
  return c.json(summary);
});

