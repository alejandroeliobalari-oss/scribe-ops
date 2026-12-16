/**
 * Owned by workstream: Directories, documents and metrics. Scribe and Provider directories, Site Training.
 * Directories are admin-only; scribes only get /my-providers (providers they have shifts with).
 */
import { Hono } from "hono";
import { and, asc, count, eq, gte, inArray, ne } from "drizzle-orm";
import {
  ProviderInput,
  ProviderUpdate,
  ScribeInput,
  ScribeUpdate,
  SiteTrainingsInput,
  type DirectoryProvider,
  type DirectoryScribe,
  type MyProvider,
} from "@scribe-ops/shared";
import { requireAdmin, requireUser } from "../auth/session";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";
import { listDocuments, myProviderIds } from "./documents";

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
  return rows.map(({ orgId: _o, createdAt: _c, ...r }) => ({
    ...r,
    siteIds: trainings.filter((t) => t.scribeId === r.id).map((t) => t.siteId),
  }));
}

async function providerRows(d: DB, orgId: string, id?: string): Promise<DirectoryProvider[]> {
  const where = id ? and(eq(providers.orgId, orgId), eq(providers.id, id)) : eq(providers.orgId, orgId);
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

async function replaceProviderSites(d: DB, orgId: string, providerId: string, siteIds: string[]) {
  const valid = await ownSiteIds(d, orgId, siteIds);
  await d.delete(providerSites).where(eq(providerSites.providerId, providerId));
  if (valid.length) await d.insert(providerSites).values(valid.map((siteId) => ({ providerId, siteId })));
}

export const directoryRoutes = new Hono<AppEnv>()
  // ---------- Scribes (admin only: holds personal email and phone) ----------
  .get("/scribes", requireAdmin(), async (c) => c.json(await scribeRows(db(c.env.DB), c.var.user.orgId)))
  .post("/scribes", requireAdmin(), async (c) => {
    const input = ScribeInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const existing = await d.select({ id: scribes.id }).from(scribes).where(eq(scribes.workEmail, input.workEmail.toLowerCase())).get();
    if (existing) return c.json({ error: "duplicate_work_email" }, 409);
    const id = newId("scr");
    await d.insert(scribes).values({
      id,
      orgId,
      ...input,
      workEmail: input.workEmail.toLowerCase(),
      ldaConfirmedAt: input.lastDayAvailable ? nowIso() : null,
    });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "scribe", id, op: "create" }));
    return c.json((await scribeRows(d, orgId, id))[0], 201);
  })
  .patch("/scribes/:id", requireAdmin(), async (c) => {
    const input = ScribeUpdate.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const current = await d.select().from(scribes).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId))).get();
    if (!current) return c.json({ error: "not_found" }, 404);
    const set: Partial<typeof scribes.$inferInsert> = { ...input };
    if (input.workEmail) set.workEmail = input.workEmail.toLowerCase();
    // An Admin entering the LDA by hand counts as a confirmation (e.g. the scribe told them in person).
    if (input.lastDayAvailable !== undefined && input.lastDayAvailable !== current.lastDayAvailable) {
      set.ldaConfirmedAt = input.lastDayAvailable ? nowIso() : null;
    }
    if (Object.keys(set).length) await d.update(scribes).set(set).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId)));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "scribe", id, op: "update" }));
    return c.json((await scribeRows(d, orgId, id))[0]);
  })
  .put("/scribes/:id/trainings", requireAdmin(), async (c) => {
    const { siteIds } = SiteTrainingsInput.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const scribe = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId))).get();
    if (!scribe) return c.json({ error: "not_found" }, 404);
    const valid = await ownSiteIds(d, orgId, siteIds);
    const existing = await d.select().from(siteTrainings).where(eq(siteTrainings.scribeId, id));
    const keep = new Set(valid);
    const toRemove = existing.filter((t) => !keep.has(t.siteId)).map((t) => t.siteId);
    const toAdd = valid.filter((s) => !existing.some((t) => t.siteId === s));
    if (toRemove.length) await d.delete(siteTrainings).where(and(eq(siteTrainings.scribeId, id), inArray(siteTrainings.siteId, toRemove)));
    const today = new Date().toISOString().slice(0, 10);
    if (toAdd.length) await d.insert(siteTrainings).values(toAdd.map((siteId) => ({ scribeId: id, siteId, trainedOn: today })));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "site_training", id, op: "update" }));
    // Directory rows embed trainings, so screens keyed on "scribe" refresh too.
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "scribe", id, op: "update" }));
    return c.json((await scribeRows(d, orgId, id))[0]);
  })

  // ---------- Providers ----------
  .get("/providers", requireAdmin(), async (c) => c.json(await providerRows(db(c.env.DB), c.var.user.orgId)))
  .post("/providers", requireAdmin(), async (c) => {
    const { siteIds, ...input } = ProviderInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const id = newId("prv");
    await d.insert(providers).values({ id, orgId, ...input });
    await replaceProviderSites(d, orgId, id, siteIds);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "provider", id, op: "create" }));
    return c.json((await providerRows(d, orgId, id))[0], 201);
  })
  .patch("/providers/:id", requireAdmin(), async (c) => {
    const { siteIds, ...input } = ProviderUpdate.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const current = await d.select({ id: providers.id }).from(providers).where(and(eq(providers.id, id), eq(providers.orgId, orgId))).get();
    if (!current) return c.json({ error: "not_found" }, 404);
    if (Object.keys(input).length) await d.update(providers).set(input).where(and(eq(providers.id, id), eq(providers.orgId, orgId)));
    if (siteIds) await replaceProviderSites(d, orgId, id, siteIds);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "provider", id, op: "update" }));
    return c.json((await providerRows(d, orgId, id))[0]);
  })
  .delete("/providers/:id", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const used = await d.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.providerId, id), eq(shifts.orgId, orgId))).get();
    if (used) return c.json({ error: "provider_has_shifts" }, 409);
    const docs = await d
      .select({ r2Key: preferenceDocuments.r2Key })
      .from(preferenceDocuments)
      .where(and(eq(preferenceDocuments.providerId, id), eq(preferenceDocuments.orgId, orgId)));
    const res = await d.delete(providers).where(and(eq(providers.id, id), eq(providers.orgId, orgId))).returning({ id: providers.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    if (docs.length) c.executionCtx.waitUntil(c.env.DOCS.delete(docs.map((x) => x.r2Key)));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "provider", id, op: "delete" }));
    return c.body(null, 204);
  })

  // ---------- Scribe view: providers I work with, with their Preference Documents ----------
  .get("/my-providers", requireUser("scribe"), async (c) => {
    const { orgId, scribeId } = c.var.user;
    if (!scribeId) return c.json([] satisfies MyProvider[]);
    const d = db(c.env.DB);
    const ids = await myProviderIds(d, orgId, scribeId);
    if (ids.length === 0) return c.json([] satisfies MyProvider[]);
    const rows = await d
      .select({ id: providers.id, name: providers.name, specialty: providers.specialty })
      .from(providers)
      .where(and(eq(providers.orgId, orgId), inArray(providers.id, ids)))
      .orderBy(asc(providers.name));
    const upcoming = await d
      .select({ providerId: shifts.providerId, startsAt: shifts.startsAt })
      .from(shifts)
      .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), ne(shifts.status, "cancelled"), gte(shifts.startsAt, nowIso())))
      .orderBy(asc(shifts.startsAt));
    const docs = await listDocuments(d, orgId, ids);
    const out: MyProvider[] = rows.map((p) => ({
      ...p,
      nextShiftAt: upcoming.find((s) => s.providerId === p.id)?.startsAt ?? null,
      documents: docs.filter((x) => x.providerId === p.id),
    }));
    return c.json(out);
  });
