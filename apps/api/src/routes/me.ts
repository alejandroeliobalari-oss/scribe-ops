import { Hono } from "hono";
import { permissionsOf, type Me } from "@scribe-ops/shared";
import { idleLimitMs, requireUser } from "../auth/session";
import { flagsFor } from "../ops/flags";
import type { AppEnv } from "../env";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/client";

export const meRoutes = new Hono<AppEnv>().get("/", requireUser(), async (c) => {
  const u = c.var.user;
  const me: Me = {
    userId: u.userId,
    orgId: u.orgId,
    email: u.email,
    name: u.name,
    role: u.role,
    scribeId: u.scribeId,
    permissions: permissionsOf(u.role),
    divisionIds: u.divisionIds,
    flags: await flagsFor(c),
    idleTimeoutMinutes: await idleLimitMs(c, u).then((ms) => (ms === null ? null : ms / 60_000)),
    ...(u.viewAsBy ? { viewAsBy: u.viewAsBy } : {}),
    ...(u.coveringFor?.length ? { coveringFor: u.coveringFor } : {}),
  };
  // The page a manager opens on (MET1, docs/adr/0031).
  if (u.role !== "scribe") {
    const row = await db(c.env.DB).select({ startPage: schema.users.startPage }).from(schema.users).where(and(eq(schema.users.id, u.userId), eq(schema.users.orgId, u.orgId))).get();
    me.startPage = row?.startPage ?? "calendar";
  }
  return c.json(me);
});
