/**
 * Day Notes (SCH9) and the Daily Ops Log (COM4), docs/adr/0025. One table, two kinds:
 * - note: one editable note per day, for everyone (division "") or one Division.
 * - log: entries in a Division's ops log for the day (who called, what was covered, what's pending).
 * Managers only. Senior roles see and write every Division; a Chief Scribe sees notes for
 * everyone and their own Divisions, and writes only their own Divisions' (everyone-notes are
 * senior-only, like holidays). Never patient information (docs/adr/0004).
 */
import { and, asc, eq, gte, lte } from "drizzle-orm";
import type { DayNotesResult } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";

const n = schema.dayNotes;

export interface NoteViewer {
  orgId: string;
  userId: string;
  /** null = senior role (every Division). */
  divisionIds: string[] | null;
}

const sees = (v: NoteViewer, divisionId: string) => v.divisionIds === null || divisionId === "" || v.divisionIds.includes(divisionId);
export const canWrite = (v: NoteViewer, divisionId: string) => v.divisionIds === null || (divisionId !== "" && v.divisionIds.includes(divisionId));

export async function listDayNotes(env: Bindings, v: NoteViewer, from: string, to: string): Promise<DayNotesResult> {
  const d = db(env.DB);
  const [rows, divisions] = await Promise.all([
    d.select().from(n).where(and(eq(n.orgId, v.orgId), gte(n.date, from), lte(n.date, to))).orderBy(asc(n.date), asc(n.createdAt)),
    d.select({ id: schema.divisions.id, name: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.orgId, v.orgId)),
  ]);
  const names = new Map(divisions.map((x) => [x.id, x.name]));
  const notes = rows
    .filter((r) => sees(v, r.divisionId))
    .map((r) => ({
      id: r.id,
      date: r.date,
      divisionId: r.divisionId,
      divisionName: r.divisionId ? (names.get(r.divisionId) ?? null) : null,
      kind: r.kind,
      body: r.body,
      authorName: r.authorName,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      // Ops log entries are edited by their author only; notes by anyone who may write the Division.
      canEdit: canWrite(v, r.divisionId) && (r.kind === "note" || r.authorUserId === v.userId || v.divisionIds === null),
    }));
  return {
    notes,
    divisions: divisions.filter((x) => sees(v, x.id)).map((x) => ({ id: x.id, name: x.name, canWrite: canWrite(v, x.id) })).sort((a, b) => a.name.localeCompare(b.name)),
    canWriteEveryone: canWrite(v, ""),
  };
}

/** Saves (or with an empty body, removes) the day's note for everyone or one Division. */
export async function saveDayNote(env: Bindings, v: NoteViewer & { name: string }, input: { date: string; divisionId: string; body: string }): Promise<string | null> {
  const d = db(env.DB);
  const existing = await d
    .select({ id: n.id })
    .from(n)
    .where(and(eq(n.orgId, v.orgId), eq(n.date, input.date), eq(n.divisionId, input.divisionId), eq(n.kind, "note")))
    .get();
  if (!input.body) {
    if (existing) await d.delete(n).where(and(eq(n.orgId, v.orgId), eq(n.id, existing.id)));
    return null;
  }
  if (existing) {
    await d.update(n).set({ body: input.body, authorUserId: v.userId, authorName: v.name, updatedAt: nowIso() }).where(and(eq(n.orgId, v.orgId), eq(n.id, existing.id)));
    return existing.id;
  }
  const id = newId("dnt");
  await d.insert(n).values({ id, orgId: v.orgId, date: input.date, divisionId: input.divisionId, kind: "note", body: input.body, authorUserId: v.userId, authorName: v.name });
  return id;
}

export async function addLogEntry(env: Bindings, v: NoteViewer & { name: string }, input: { date: string; divisionId: string; body: string }): Promise<string> {
  const id = newId("dnt");
  await db(env.DB).insert(n).values({ id, orgId: v.orgId, date: input.date, divisionId: input.divisionId, kind: "log", body: input.body, authorUserId: v.userId, authorName: v.name });
  return id;
}

export async function getNote(env: Bindings, orgId: string, id: string) {
  return db(env.DB).select().from(n).where(and(eq(n.orgId, orgId), eq(n.id, id))).get();
}

export async function deleteNote(env: Bindings, orgId: string, id: string): Promise<void> {
  await db(env.DB).delete(n).where(and(eq(n.orgId, orgId), eq(n.id, id)));
}
