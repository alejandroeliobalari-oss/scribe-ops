/**
 * Owned by workstream: Directories, documents and metrics. Scribe and Provider directories, Site Training.
 * Every manager can read them (Chief Scribes see only their Divisions' Providers); changing them
 * needs edit_directory (senior roles, docs/adr/0011). Chief Scribes send Change Requests instead.
 * With the scribe_profiles flag on (docs/adr/0023), a Chief Scribe also edits the Scribes whose
 * Division they manage (a Scribe may be in several); only senior roles set a Scribe's Divisions.
 */
import { Hono } from "hono";
import { rememberDeleted } from "../admin/restore";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import {
  ProviderInput,
  ProviderUpdate,
  ScribeInput,
  ScribeUpdate,
  SiteTrainingsInput,
  type DirectoryProvider,
  type DirectoryScribe,
} from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { canSetScribeDivision } from "@scribe-ops/shared";
import { applyScribeFields, divisionIdsBy, divisionIdsOf, loadScribe, mayEditScribe, ownDivisions, replaceDivisions, replaceTrainings } from "../scribe-profiles/service";
import { providerFilter } from "../auth/scope";
import type { SQL } from "drizzle-orm";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";
import { visibleScribeIds } from "../clients/wall";
import { OTHER_COMPANY_EMAIL, emailInOtherCompany } from "../company/email";


const { scribes, providers, providerSites, siteTrainings, sites, shifts, preferenceDocuments } = schema;

/** Site ids must belong to the caller's org. Returns the filtered list. */
async function ownSiteIds(d: DB, orgId: string, siteIds: string[]): Promise<string[]> {
  if (siteIds.length === 0) return [];
  const rows = await d.select({ id: sites.id }).from(sites).where(and(eq(sites.orgId, orgId), inArray(sites.id, siteIds)));
  return rows.map((r) => r.id);
}

async function scribeRows(d: DB, orgId: string, id?: string): Promise<DirectoryScribe[]> {
  const where = id ? and(eq(scribes.orgId, orgId), eq(scribes.id, id)) : eq(scribes.orgId, orgId);
  const rows = await d.select().from(scribes).where(where).orderBy(asc(scribes.name));
  if (rows.length === 0) return [];
  const trainings = await d
    .select({ scribeId: siteTrainings.scribeId, siteId: siteTrainings.siteId })
    .from(siteTrainings)
    .where(inArray(siteTrainings.scribeId, rows.map((r) => r.id)));
  const divs = await divisionIdsBy(d, rows.map((r) => r.id));
  // The calendar feed token is the scribe's own secret (POR1): never send it to admins.
  return rows.map(({ orgId: _o, createdAt: _c, calendarFeedToken: _t, ...r }) => ({
    ...r,
    divisionIds: divs.get(r.id) ?? [],
    siteIds: trainings.filter((t) => t.scribeId === r.id).map((t) => t.siteId),
  }));
}

async function providerRows(d: DB, orgId: string, id?: string, scope?: SQL): Promise<DirectoryProvider[]> {
  const where = and(id ? and(eq(providers.orgId, orgId), eq(providers.id, id)) : eq(providers.orgId, orgId), scope);
  const rows = await d.select().from(providers).where(where).orderBy(asc(providers.name));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const links = await d.select().from(providerSites).where(inArray(providerSites.providerId, ids));
  const docs = await d
    .select({ providerId: preferenceDocuments.providerId, n: count() })
    .from(preferenceDocuments)
    .where(and(eq(preferenceDocuments.orgId, orgId), inArray(preferenceDocuments.providerId, ids)))
    .groupBy(preferenceDocuments.providerId);
  return rows.map(({ orgId: _o, createdAt: _c, ...r }) => ({
    ...r,
    siteIds: links.filter((l) => l.providerId === r.id).map((l) => l.siteId),
    documentCount: docs.find((x) => x.providerId === r.id)?.n ?? 0,
  }));
}

/** A Provider's Division must belong to the org (null/absent is fine). */
async function ownDivision(d: DB, orgId: string, divisionId: string | null | undefined): Promise<boolean> {
  if (!divisionId) return true;
  const row = await d.select({ id: schema.divisions.id }).from(schema.divisions).where(and(eq(schema.divisions.id, divisionId), eq(schema.divisions.orgId, orgId))).get();
  return !!row;
}

async function replaceProviderSites(d: DB, orgId: string, providerId: string, siteIds: string[]) {
  const valid = await ownSiteIds(d, orgId, siteIds);
  await d.delete(providerSites).where(eq(providerSites.providerId, providerId));
  if (valid.length) await d.insert(providerSites).values(valid.map((siteId) => ({ providerId, siteId })));
}

export const directoryRoutes = new Hono<AppEnv>()
  // ---------- Scribes (admin only: holds personal email and phone) ----------
  .get("/scribes", requireAdmin(), async (c) => {
    // The client wall (docs/adr/0035): Chief Scribes see their Divisions' Scribes; a Senior Chief limited to some Clients, those Clients'.
    const d = db(c.env.DB);
    const [rows, seen] = await Promise.all([scribeRows(d, c.var.user.orgId), visibleScribeIds(d, c.var.user)]);
    return c.json(seen === "all" ? rows : rows.filter((r) => seen.has(r.id)));
  })
  .post("/scribes", requireManager("edit_directory"), async (c) => {
    const input = ScribeInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const existing = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.workEmail, input.workEmail.toLowerCase()))).get();
    if (existing) return c.json({ error: "duplicate_work_email" }, 409);
    if (await emailInOtherCompany(d, orgId, input.workEmail)) return c.json({ error: "duplicate_work_email", message: OTHER_COMPANY_EMAIL }, 409);
    const { divisionIds, ...fields } = input;
    if (divisionIds && !(await ownDivisions(d, orgId, divisionIds))) return c.json({ error: "invalid_input", message: "Unknown division" }, 400);
    const id = newId("scr");
    await d.insert(scribes).values({
      id,
      orgId,
      ...fields,
      workEmail: input.workEmail.toLowerCase(),
      ldaConfirmedAt: input.lastDayAvailable ? nowIso() : null,
    });
    if (divisionIds?.length) await replaceDivisions(d, id, divisionIds);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "scribe", id, op: "create" }));
    return c.json((await scribeRows(d, orgId, id))[0], 201);
  })
  .patch("/scribes/:id", requireAdmin(), async (c) => {
    const { divisionIds, ...input } = ScribeUpdate.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const current = await loadScribe(d, orgId, id);
    if (!current) return c.json({ error: "not_found" }, 404);
    const currentDivisions = await divisionIdsOf(d, id);
    if (!(await mayEditScribe(c, currentDivisions))) return c.json({ error: "forbidden" }, 403);
    const moving = divisionIds !== undefined && [...new Set(divisionIds)].sort().join() !== currentDivisions.join();
    if (moving) {
      if (!canSetScribeDivision(c.var.user.role)) return c.json({ error: "forbidden", message: "Only senior roles change a scribe's divisions." }, 403);
      if (!(await ownDivisions(d, orgId, divisionIds))) return c.json({ error: "invalid_input", message: "Unknown division" }, 400);
    }
    if (input.workEmail) {
      const taken = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.workEmail, input.workEmail.toLowerCase()))).get();
      if (taken && taken.id !== id) return c.json({ error: "duplicate_work_email" }, 409);
      if (await emailInOtherCompany(d, orgId, input.workEmail)) return c.json({ error: "duplicate_work_email", message: OTHER_COMPANY_EMAIL }, 409);
    }
    await applyScribeFields(d, orgId, current, input);
    if (moving) await replaceDivisions(d, id, divisionIds);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "scribe", id, op: "update" }));
    return c.json((await scribeRows(d, orgId, id))[0]);
  })
  .put("/scribes/:id/trainings", requireAdmin(), async (c) => {
    const { siteIds } = SiteTrainingsInput.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const scribe = await loadScribe(d, orgId, id);
    if (!scribe) return c.json({ error: "not_found" }, 404);
    if (!(await mayEditScribe(c, await divisionIdsOf(d, id)))) return c.json({ error: "forbidden" }, 403);
    await replaceTrainings(d, orgId, id, siteIds);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "site_training", id, op: "update" }));
    // Directory rows embed trainings, so screens keyed on "scribe" refresh too.
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "scribe", id, op: "update" }));
    return c.json((await scribeRows(d, orgId, id))[0]);
  })

  // ---------- Providers ----------
  .get("/providers", requireAdmin(), async (c) =>
    c.json(await providerRows(db(c.env.DB), c.var.user.orgId, undefined, await providerFilter(c, providers.id))),
  )
  .post("/providers", requireManager("edit_directory"), async (c) => {
    const { siteIds, ...input } = ProviderInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    if (!(await ownDivision(d, orgId, input.divisionId))) return c.json({ error: "invalid_input", message: "Unknown division" }, 400);
    const id = newId("prv");
    await d.insert(providers).values({ id, orgId, ...input });
    await replaceProviderSites(d, orgId, id, siteIds);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "provider", id, op: "create" }));
    return c.json((await providerRows(d, orgId, id))[0], 201);
  })
  .patch("/providers/:id", requireManager("edit_directory"), async (c) => {
    const { siteIds, ...input } = ProviderUpdate.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const current = await d.select({ id: providers.id }).from(providers).where(and(eq(providers.id, id), eq(providers.orgId, orgId))).get();
    if (!current) return c.json({ error: "not_found" }, 404);
    if (!(await ownDivision(d, orgId, input.divisionId))) return c.json({ error: "invalid_input", message: "Unknown division" }, 400);
    if (Object.keys(input).length) await d.update(providers).set(input).where(and(eq(providers.id, id), eq(providers.orgId, orgId)));
    if (siteIds) await replaceProviderSites(d, orgId, id, siteIds);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "provider", id, op: "update" }));
    return c.json((await providerRows(d, orgId, id))[0]);
  })
  .delete("/providers/:id", requireManager("edit_directory"), async (c) => {
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const used = await d.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.providerId, id), eq(shifts.orgId, orgId))).get();
    if (used) return c.json({ error: "provider_has_shifts" }, 409);
    const docs = await d
      .select({ r2Key: preferenceDocuments.r2Key })
      .from(preferenceDocuments)
      .where(and(eq(preferenceDocuments.providerId, id), eq(preferenceDocuments.orgId, orgId)));
    // Kept for Restore deleted records (ADM9, workstream 8); preference documents can't come back.
    const snapshot = await d.select().from(providers).where(and(eq(providers.id, id), eq(providers.orgId, orgId))).get();
    if (snapshot) {
      const links = await d.select({ siteId: providerSites.siteId }).from(providerSites).where(eq(providerSites.providerId, id));
      await rememberDeleted(c, "provider", id, snapshot.name, { row: snapshot, siteIds: links.map((l) => l.siteId) });
    }
    const res = await d.delete(providers).where(and(eq(providers.id, id), eq(providers.orgId, orgId))).returning({ id: providers.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    if (docs.length && c.env.DOCS) c.executionCtx.waitUntil(c.env.DOCS.delete(docs.map((x) => x.r2Key)));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "provider", id, op: "delete" }));
    return c.body(null, 204);
  });
