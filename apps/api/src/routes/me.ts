import { Hono } from "hono";
import { permissionsOf, type Me } from "@scribe-ops/shared";
import { requireUser } from "../auth/session";
import type { AppEnv } from "../env";

export const meRoutes = new Hono<AppEnv>().get("/", requireUser(), (c) => {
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
  };
  return c.json(me);
});
