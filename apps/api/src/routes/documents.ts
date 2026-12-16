/**
 * Owned by workstream: Directories, documents and metrics. Preference Document upload/download via the DOCS R2 bucket.
 * Admins manage documents for any provider; a Scribe can list and download them only for
 * providers they have shifts with (recent or upcoming). No patient information (docs/adr/0004).
 */
import { Hono } from "hono";
import { and, desc, eq, gte, inArray, ne } from "drizzle-orm";
import {
  PREFERENCE_DOCUMENT_MAX_BYTES,
  PREFERENCE_DOCUMENT_TYPES,
  type PreferenceDocument,
} from "@scribe-ops/shared";
import { requireAdmin, requireUser } from "../auth/session";
import { db, newId, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv, SessionUser } from "../env";

const { preferenceDocuments: docs, providers, shifts } = schema;

/** How far back a past shift still lets a Scribe see that provider's documents. */
const SCRIBE_LOOKBACK_DAYS = 60;

/** Providers a Scribe has a non-cancelled shift with, from SCRIBE_LOOKBACK_DAYS ago onward. */
export async function myProviderIds(d: DB, orgId: string, scribeId: string): Promise<string[]> {
  const since = new Date(Date.now() - SCRIBE_LOOKBACK_DAYS * 86_400_000).toISOString();
  const rows = await d
    .selectDistinct({ providerId: shifts.providerId })
    .from(shifts)
    .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), ne(shifts.status, "cancelled"), gte(shifts.startsAt, since)));
  return rows.map((r) => r.providerId);
}

async function canSeeProvider(d: DB, user: SessionUser, providerId: string): Promise<boolean> {
  if (user.role === "admin") return true;
  if (!user.scribeId) return false;
  return (await myProviderIds(d, user.orgId, user.scribeId)).includes(providerId);
}

export async function listDocuments(d: DB, orgId: string, providerIds: string[]): Promise<PreferenceDocument[]> {
  if (providerIds.length === 0) return [];
  return d
    .select({
      id: docs.id,
      providerId: docs.providerId,
      fileName: docs.fileName,
      contentType: docs.contentType,
      sizeBytes: docs.sizeBytes,
      uploadedBy: docs.uploadedBy,
      createdAt: docs.createdAt,
    })
    .from(docs)
    .where(and(eq(docs.orgId, orgId), inArray(docs.providerId, providerIds)))
    .orderBy(desc(docs.createdAt));
}

/** Keep file names safe for headers and R2 keys. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "document";
  const cleaned = base.replace(/[^\w.\- ()]/g, "_").replace(/\s+/g, " ").trim().slice(0, 120);
  return cleaned || "document";
}

export const documentRoutes = new Hono<AppEnv>()
  .get("/providers/:providerId", requireUser(), async (c) => {
    const providerId = c.req.param("providerId");
    const d = db(c.env.DB);
    if (!(await canSeeProvider(d, c.var.user, providerId))) return c.json({ error: "forbidden" }, 403);
    return c.json(await listDocuments(d, c.var.user.orgId, [providerId]));
  })
  .post("/providers/:providerId", requireAdmin(), async (c) => {
    const providerId = c.req.param("providerId");
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const provider = await d.select({ id: providers.id }).from(providers).where(and(eq(providers.id, providerId), eq(providers.orgId, orgId))).get();
    if (!provider) return c.json({ error: "not_found" }, 404);

    const body = await c.req.parseBody();
    // The upload form makes the Admin tick "contains no patient information" (docs/adr/0004).
    if (body.noPatientInfo !== "true") return c.json({ error: "no_patient_info_not_confirmed" }, 400);
    const file = body.file;
    if (!(file instanceof File)) return c.json({ error: "file_required" }, 400);
    if (file.size === 0) return c.json({ error: "empty_file" }, 400);
    if (file.size > PREFERENCE_DOCUMENT_MAX_BYTES) return c.json({ error: "file_too_large", maxBytes: PREFERENCE_DOCUMENT_MAX_BYTES }, 413);
    const contentType = file.type || "application/octet-stream";
    if (!(PREFERENCE_DOCUMENT_TYPES as readonly string[]).includes(contentType)) {
      return c.json({ error: "unsupported_type", allowed: PREFERENCE_DOCUMENT_TYPES }, 415);
    }

    const id = newId("doc");
    const fileName = cleanFileName(file.name);
    const r2Key = `${orgId}/providers/${providerId}/${id}/${fileName}`;
    await c.env.DOCS.put(r2Key, file.stream(), { httpMetadata: { contentType } });
    const row = { id, orgId, providerId, fileName, contentType, sizeBytes: file.size, r2Key, uploadedBy: userId };
    try {
      await d.insert(docs).values(row);
    } catch (e) {
      await c.env.DOCS.delete(r2Key);
      throw e;
    }
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "preference_document", id, op: "create" }));
    // Provider rows carry a document count.
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "provider", id: providerId, op: "update" }));
    const { r2Key: _k, orgId: _o, ...out } = row;
    return c.json({ ...out, createdAt: new Date().toISOString() } satisfies PreferenceDocument, 201);
  })
  .get("/:id/download", requireUser(), async (c) => {
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const doc = await d.select().from(docs).where(and(eq(docs.id, id), eq(docs.orgId, c.var.user.orgId))).get();
    if (!doc || !(await canSeeProvider(d, c.var.user, doc.providerId))) return c.json({ error: "not_found" }, 404);
    const obj = await c.env.DOCS.get(doc.r2Key);
    if (!obj) return c.json({ error: "not_found" }, 404);
    const inline = c.req.query("inline") === "1";
    return new Response(obj.body, {
      headers: {
        "content-type": doc.contentType,
        "content-length": String(doc.sizeBytes),
        "content-disposition": `${inline ? "inline" : "attachment"}; filename="${doc.fileName.replace(/"/g, "")}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  })
  .delete("/:id", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const res = await d.delete(docs).where(and(eq(docs.id, id), eq(docs.orgId, orgId))).returning({ r2Key: docs.r2Key, providerId: docs.providerId });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    await c.env.DOCS.delete(res[0].r2Key);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "preference_document", id, op: "delete" }));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "provider", id: res[0].providerId, op: "update" }));
    return c.body(null, 204);
  });
