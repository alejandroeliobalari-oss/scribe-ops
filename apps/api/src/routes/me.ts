import { Hono } from "hono";
import { allowed, isManager, type Me } from "@scribe-ops/shared";
import { idleLimitMs, requireSignedIn, userSwitcherOn } from "../auth/session";
import { flagsFor } from "../ops/flags";
import type { AppEnv } from "../env";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { linkedProviders } from "../provider-portal/load";
import { orgZone } from "../org-zone";
import { wordsForMe } from "../words/service";
import { orgHasClientLevel } from "../structure/service";
import { isSettingUp } from "../setup/service";
import { brandOf, companyById } from "../company/address";

export const meRoutes = new Hono<AppEnv>().get("/", requireSignedIn(), async (c) => {
  const u = c.var.user;
  const me: Me = {
    userId: u.userId,
    orgId: u.orgId,
    email: u.email,
    name: u.name,
    role: u.role,
    scribeId: u.scribeId,
    permissions: u.permissions,
    ...(u.roleName && u.roleId ? { roleName: u.roleName, roleId: u.roleId } : {}),
    divisionIds: u.divisionIds,
    orgTimezone: await orgZone(db(c.env.DB), u.orgId),
    flags: await flagsFor(c),
    idleTimeoutMinutes: await idleLimitMs(c, u).then((ms) => (ms === null ? null : ms / 60_000)),
    ...(u.viewAsBy ? { viewAsBy: u.viewAsBy } : {}),
    // User type switcher: local and staging only, for the senior roles (or whoever is acting as someone).
    ...(userSwitcherOn(c.env) && (u.viewAsBy || allowed(u, "view_as")) ? { userSwitcher: true } : {}),
    ...(u.support ? { support: { staffName: u.support.staffName, endsAt: u.support.endsAt } } : {}),
    ...(u.coveringFor?.length ? { coveringFor: u.coveringFor } : {}),
  };
  // The company's words (docs/adr/0066); absent when they are Roster's defaults.
  const words = await wordsForMe(db(c.env.DB), u.orgId);
  if (words) me.words = words;
  // A company with no Client level hides its client pages (docs/adr/0070).
  if (!(await orgHasClientLevel(db(c.env.DB), u.orgId))) me.noClients = true;
  // First-run setup still open (docs/adr/0072): Today shows the checklist, and other pages link back to it.
  if (allowed(u, "settings") && (await isSettingUp(db(c.env.DB), u.orgId))) me.settingUp = true;
  // The page a manager opens on (MET1, docs/adr/0031).
  if (isManager(u.role)) {
    const row = await db(c.env.DB).select({ startPage: schema.users.startPage }).from(schema.users).where(and(eq(schema.users.id, u.userId), eq(schema.users.orgId, u.orgId))).get();
    me.startPage = row?.startPage ?? "calendar";
  }
  // Client logins (docs/adr/0036): which Client they look at.
  if (u.role === "client" && u.clientId) {
    const row = await db(c.env.DB).select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(and(eq(schema.clients.id, u.clientId), eq(schema.clients.orgId, u.orgId))).get();
    if (row) me.client = row;
  }
  // Provider logins (docs/adr/0051): the Providers they see.
  if (u.role === "provider") {
    const ps = await linkedProviders(db(c.env.DB), u.orgId, u.userId);
    me.providers = ps.map((p) => ({ id: p.id, name: p.name }));
  }
  // Their company (docs/adr/0067), for the header.
  const org = await companyById(c.env.DB, u.orgId);
  if (org) me.company = { ...brandOf(org), ...(org.signInDomains?.[0] && isManager(u.role) ? { emailDomain: org.signInDomains[0] } : {}) };
  return c.json(me);
});
