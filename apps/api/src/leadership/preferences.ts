/**
 * Preference sheet summary (CHF5, docs/adr/0048). The AI turns a Provider's preference sheet into
 * 5 short points: from an uploaded Preference Document when R2 is on (text files are read as they
 * are; PDFs and Word files through Workers AI's document conversion), or from pasted text. The
 * chief edits and approves them; only approved points reach Scribes on the Prep Card. Any point
 * that looks like patient information is dropped, and the sheet itself is never stored here.
 */
import { and, eq } from "drizzle-orm";
import { checkPatientInfo, fallbackPoints, parsePoints, PREFERENCE_POINTS, type PreferenceSummary } from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { AI_MODEL, type AiRunner } from "../assistant/extract";

const { preferenceSummaries, preferenceDocuments } = schema;
/** The AI reads at most this much of a sheet. */
const MAX_SHEET_CHARS = 12_000;

export type ReadError = "r2_off" | "not_found" | "unreadable";

/** The text of an uploaded Preference Document, or why it can't be read. */
export async function readDocument(env: Bindings, orgId: string, providerId: string, documentId: string): Promise<{ ok: true; text: string; fileName: string } | { ok: false; error: ReadError }> {
  const doc = await db(env.DB)
    .select()
    .from(preferenceDocuments)
    .where(and(eq(preferenceDocuments.id, documentId), eq(preferenceDocuments.orgId, orgId), eq(preferenceDocuments.providerId, providerId)))
    .get();
  if (!doc) return { ok: false, error: "not_found" };
  if (!env.DOCS) return { ok: false, error: "r2_off" };
  const obj = await env.DOCS.get(doc.r2Key);
  if (!obj) return { ok: false, error: "not_found" };
  try {
    if (doc.contentType.startsWith("text/")) return { ok: true, text: await obj.text(), fileName: doc.fileName };
    const blob = new Blob([await obj.arrayBuffer()], { type: doc.contentType });
    const out = await env.AI.toMarkdown({ name: doc.fileName, blob });
    const text = "data" in out ? out.data : "";
    if (!text.trim()) return { ok: false, error: "unreadable" };
    return { ok: true, text, fileName: doc.fileName };
  } catch {
    return { ok: false, error: "unreadable" };
  }
}

/** Without patient information: drops any point the guard flags. */
function clean(points: string[], max: number): string[] {
  return points.filter((p) => !checkPatientInfo(p).some((f) => f.severity === "block")).slice(0, max);
}

/** Up to `max` points (Settings > People, default 5) from a sheet's text: the AI's, or the sheet's first lines when the AI is unavailable. */
export async function summarizeSheet(ai: AiRunner | undefined, providerName: string, text: string, max: number = PREFERENCE_POINTS): Promise<{ points: string[]; byAi: boolean }> {
  const sheet = text.slice(0, MAX_SHEET_CHARS);
  if (ai) {
    try {
      const out = await ai.run(AI_MODEL, {
        messages: [
          {
            role: "system",
            content:
              "You summarise a physician's preference sheet for the medical scribe who will work with them. " +
              `Write exactly ${max} short points, one per line, no numbering or bullets, each under 25 words: ` +
              "the things a scribe most needs to do or avoid (charting style, templates, what to document, how the provider likes to work). " +
              "Use only what the sheet says. Never include patient names, dates of birth, record numbers or any patient information.",
          },
          { role: "user", content: `Provider: ${providerName}\n\nPreference sheet:\n${sheet}` },
        ],
        temperature: 0.2,
        max_tokens: 400,
      });
      const raw = (out as { response?: unknown } | null)?.response;
      const points = typeof raw === "string" ? clean(parsePoints(raw, 20), max) : [];
      if (points.length >= Math.min(3, max)) return { points, byAi: true };
    } catch {
      // Fall through to the plain version.
    }
  }
  return { points: clean(fallbackPoints(sheet), max), byAi: false };
}

type Row = typeof preferenceSummaries.$inferSelect;
export const summaryView = (r: Row): PreferenceSummary => ({
  providerId: r.providerId,
  points: r.points,
  status: r.status,
  source: r.source,
  fileName: r.fileName,
  byAi: r.byAi,
  approvedBy: r.approvedByName,
  approvedAt: r.approvedAt,
  updatedAt: r.updatedAt,
});

export async function getSummary(d: DB, orgId: string, providerId: string): Promise<PreferenceSummary | null> {
  const r = await d.select().from(preferenceSummaries).where(and(eq(preferenceSummaries.providerId, providerId), eq(preferenceSummaries.orgId, orgId))).get();
  return r ? summaryView(r) : null;
}

/** Saves a new draft (a fresh summary always needs approving again). */
export async function saveDraft(d: DB, orgId: string, providerId: string, v: { points: string[]; byAi: boolean; source: "file" | "text"; documentId: string | null; fileName: string | null }): Promise<PreferenceSummary> {
  const now = new Date().toISOString();
  const fields = { points: v.points, byAi: v.byAi, source: v.source, documentId: v.documentId, fileName: v.fileName, status: "draft" as const, approvedBy: null, approvedByName: null, approvedAt: null, updatedAt: now };
  await d.insert(preferenceSummaries).values({ providerId, orgId, ...fields }).onConflictDoUpdate({ target: preferenceSummaries.providerId, set: fields });
  return (await getSummary(d, orgId, providerId))!;
}

/** The chief's edits; approve makes the points visible to Scribes. */
export async function editSummary(d: DB, orgId: string, providerId: string, points: string[], approve: boolean, by: { userId: string; name: string }): Promise<PreferenceSummary | null> {
  const r = await d.select().from(preferenceSummaries).where(and(eq(preferenceSummaries.providerId, providerId), eq(preferenceSummaries.orgId, orgId))).get();
  if (!r) return null;
  const now = new Date().toISOString();
  const changed = JSON.stringify(points) !== JSON.stringify(r.points);
  const status = approve ? "approved" : changed ? "draft" : r.status;
  await d
    .update(preferenceSummaries)
    .set({
      points,
      status,
      updatedAt: now,
      ...(approve ? { approvedBy: by.userId, approvedByName: by.name, approvedAt: now } : status === "draft" ? { approvedBy: null, approvedByName: null, approvedAt: null } : {}),
    })
    .where(eq(preferenceSummaries.providerId, providerId));
  return getSummary(d, orgId, providerId);
}

/** Approved points for the Prep Card; none while it's a draft. */
export async function approvedPoints(d: DB, orgId: string, providerId: string): Promise<string[] | undefined> {
  const r = await d
    .select({ points: preferenceSummaries.points })
    .from(preferenceSummaries)
    .where(and(eq(preferenceSummaries.providerId, providerId), eq(preferenceSummaries.orgId, orgId), eq(preferenceSummaries.status, "approved")))
    .get();
  return r?.points.length ? r.points : undefined;
}
