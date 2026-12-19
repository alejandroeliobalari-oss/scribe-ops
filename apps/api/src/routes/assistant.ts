/**
 * The Review Queue and sending LDA Requests change Scribe records, so they need edit_directory
 * (senior roles, docs/adr/0011); every manager can read who is due or leaving. Owned by workstream: AI assistant: LDA, inbox and Review Queue. Review Queue (suggestions), LDA requests, departures. */
import { Hono } from "hono";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { ApproveSuggestionInput, AssistantSettingsInput, SuggestionPayload, type AssistantStatus, type SuggestionView } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import { getGoogleAccessToken } from "../google/token";
import type { AppEnv, Bindings } from "../env";
import { applySuggestion, ApplyError } from "../assistant/apply";
import { getDepartures } from "../assistant/departures";
import { processInbox } from "../assistant/inbox";
import { findDue, logLdaRequest, sendDueLdaRequests } from "../assistant/lda";
import { getSettings, updateSettings } from "../assistant/settings";
import { shiftLabel } from "../assistant/util";
import type { AiRunner } from "../assistant/extract";
import { reviewScope } from "../assistant/review-scope";

const t = schema.suggestions;

async function googleConnected(env: Bindings, orgId: string): Promise<boolean> {
  try {
    await getGoogleAccessToken(env, orgId);
    return true;
  } catch {
    return false;
  }
}

/** Resolves scribe/provider names and shift labels for the Review Queue. */
async function toViews(env: Bindings, orgId: string, rows: (typeof t.$inferSelect)[]): Promise<SuggestionView[]> {
  const d = db(env.DB);
  const scribeIds = [...new Set(rows.flatMap((r) => (r.scribeId ? [r.scribeId] : [])))];
  const providerIds = [...new Set(rows.flatMap((r) => (r.providerId ? [r.providerId] : [])))];
  const shiftIds = [
    ...new Set(
      rows.flatMap((r) => {
        const p = r.payload as { shiftId?: string; task?: { shiftId?: string | null } };
        const id = p.shiftId ?? p.task?.shiftId;
        return id ? [id] : [];
      }),
    ),
  ];
  const scribes = scribeIds.length
    ? await d.select({ id: schema.scribes.id, name: schema.scribes.name }).from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), inArray(schema.scribes.id, scribeIds)))
    : [];
  const providers = providerIds.length
    ? await d.select({ id: schema.providers.id, name: schema.providers.name }).from(schema.providers).where(and(eq(schema.providers.orgId, orgId), inArray(schema.providers.id, providerIds)))
    : [];
  const shifts = shiftIds.length
    ? await d
        .select({
          id: schema.shifts.id,
          startsAt: schema.shifts.startsAt,
          endsAt: schema.shifts.endsAt,
          siteName: schema.sites.name,
          timezone: schema.sites.timezone,
          providerName: schema.providers.name,
        })
        .from(schema.shifts)
        .innerJoin(schema.sites, eq(schema.sites.id, schema.shifts.siteId))
        .innerJoin(schema.providers, eq(schema.providers.id, schema.shifts.providerId))
        .where(and(eq(schema.shifts.orgId, orgId), inArray(schema.shifts.id, shiftIds)))
    : [];
  const scribeName = new Map(scribes.map((s) => [s.id, s.name]));
  const providerName = new Map(providers.map((p) => [p.id, p.name]));
  const label = new Map(shifts.map((s) => [s.id, shiftLabel(s)]));

  return rows.flatMap((r) => {
    const payload = SuggestionPayload.safeParse(r.payload);
    if (!payload.success) return [];
    const p = r.payload as { shiftId?: string; task?: { shiftId?: string | null } };
    const sid = p.shiftId ?? p.task?.shiftId ?? null;
    return [
      {
        id: r.id,
        kind: r.kind,
        status: r.status,
        summary: r.summary,
        rationale: r.rationale,
        payload: payload.data,
        confidence: r.confidence,
        gmailMessageId: r.gmailMessageId,
        scribeName: r.scribeId ? scribeName.get(r.scribeId) ?? null : null,
        providerName: r.providerId ? providerName.get(r.providerId) ?? null : null,
        shiftLabel: sid ? label.get(sid) ?? null : null,
        decidedAt: r.decidedAt,
        createdAt: r.createdAt,
      },
    ];
  });
}

const StatusFilter = z.enum(["pending", "approved", "rejected", "expired"]).default("pending");

export const assistantRoutes = new Hono<AppEnv>()
  // ---- Review Queue ----
  .get("/suggestions", requireManager("edit_directory"), async (c) => {
    const status = StatusFilter.parse(c.req.query("status") ?? undefined);
    const orgId = c.var.user.orgId;
    const rows = await db(c.env.DB)
      .select()
      .from(t)
      .where(and(eq(t.orgId, orgId), eq(t.status, status)))
      .orderBy(desc(status === "pending" ? t.createdAt : t.decidedAt))
      .limit(200);
    const visible = await reviewScope(c, rows);
    return c.json(await toViews(c.env, orgId, rows.filter(visible)));
  })
  .get("/suggestions/count", requireManager("edit_directory"), async (c) => {
    const rows = await db(c.env.DB)
      .select({ id: t.id, scribeId: t.scribeId, providerId: t.providerId, payload: t.payload })
      .from(t)
      .where(and(eq(t.orgId, c.var.user.orgId), eq(t.status, "pending")));
    const visible = await reviewScope(c, rows);
    return c.json({ pending: rows.filter(visible).length });
  })
  .post("/suggestions/:id/approve", requireManager("edit_directory"), async (c) => {
    const input = ApproveSuggestionInput.parse(await c.req.json().catch(() => ({})));
    const id = c.req.param("id");
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const row = await d.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
    // Out-of-scope suggestions answer 404, like every other scoped record (docs/adr/0054).
    if (!row || !(await reviewScope(c, [row]))(row)) return c.json({ error: "not_found" }, 404);
    if (row.status !== "pending") return c.json({ error: "already_decided", status: row.status }, 409);

    const original = SuggestionPayload.parse(row.payload);
    const payload = input.payload ?? original;
    if (payload.kind !== original.kind) return c.json({ error: "kind_mismatch" }, 400);
    // Edits may change the details, never who the change is about.
    if ("scribeId" in original && "scribeId" in payload && payload.scribeId !== original.scribeId)
      return c.json({ error: "subject_changed" }, 400);
    if ("providerId" in original && "providerId" in payload && payload.providerId !== original.providerId)
      return c.json({ error: "subject_changed" }, 400);

    // Claim the row first so a double click (or two devices) can't apply it twice.
    const claimed = await d
      .update(t)
      .set({ status: "approved", decidedBy: userId, decidedAt: nowIso(), payload: payload as unknown as Record<string, unknown> })
      .where(and(eq(t.id, id), eq(t.orgId, orgId), eq(t.status, "pending")))
      .returning({ id: t.id });
    if (!claimed[0]) return c.json({ error: "already_decided" }, 409);

    try {
      const applied = await applySuggestion(c.env, orgId, payload, row.gmailMessageId);
      await d.insert(schema.automationLog).values({ id: newId("aut"), orgId, kind: "suggestion_approved", subjectId: id });
      for (const e of applied.events ?? []) publish(c.executionCtx, { env: c.env, orgId }, e);
      c.executionCtx.waitUntil(
        Promise.all([
          emitLive(c.env, orgId, { entity: "suggestion", id, op: "update" }),
          ...applied.changed.map((ch) => emitLive(c.env, orgId, ch)),
        ]),
      );
      return c.json({ ok: true, followUpTaskId: applied.followUpTaskId ?? null });
    } catch (e) {
      // Put it back so the Admin can edit or reject it.
      await d.update(t).set({ status: "pending", decidedBy: null, decidedAt: null, payload: row.payload }).where(eq(t.id, id));
      if (e instanceof ApplyError) return c.json({ error: e.code, message: e.message }, 409);
      throw e;
    }
  })
  .post("/suggestions/:id/reject", requireManager("edit_directory"), async (c) => {
    const id = c.req.param("id");
    const { orgId, userId } = c.var.user;
    const row = await db(c.env.DB).select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
    if (!row || !(await reviewScope(c, [row]))(row)) return c.json({ error: "not_found_or_decided" }, 404);
    const res = await db(c.env.DB)
      .update(t)
      .set({ status: "rejected", decidedBy: userId, decidedAt: nowIso() })
      .where(and(eq(t.id, id), eq(t.orgId, orgId), eq(t.status, "pending")))
      .returning({ id: t.id });
    if (!res[0]) return c.json({ error: "not_found_or_decided" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "suggestion", id, op: "update" }));
    return c.json({ ok: true });
  })

  // ---- Inbox ----
  .post("/inbox/run", requireManager("edit_directory"), async (c) => {
    const res = await processInbox(c.env, c.var.user.orgId, c.env.AI as unknown as AiRunner);
    return c.json(res);
  })

  // ---- Settings and status ----
  .get("/status", requireManager("edit_directory"), async (c) => {
    const orgId = c.var.user.orgId;
    const s = await getSettings(c.env, orgId);
    const body: AssistantStatus = {
      ldaRequestEveryWeeks: s.ldaRequestEveryWeeks,
      ldaRequestDaysBefore: s.ldaRequestDaysBefore,
      ldaRequestsEnabled: s.ldaRequestsEnabled,
      inboxEnabled: s.inboxEnabled,
      googleConnected: await googleConnected(c.env, orgId),
      lastInboxRunAt: s.lastInboxRunAt,
      lastInboxError: s.lastInboxError,
    };
    return c.json(body);
  })
  .put("/settings", requireManager("settings"), async (c) => {
    const input = AssistantSettingsInput.partial().parse(await c.req.json());
    const s = await updateSettings(c.env, c.var.user.orgId, input);
    return c.json(s);
  })

  // ---- LDA Requests ----
  .get("/lda-requests/due", requireManager(), async (c) => c.json(await findDue(c.env, c.var.user.orgId)))
  .post("/lda-requests/send", requireManager("edit_directory"), async (c) => c.json(await sendDueLdaRequests(c.env, c.var.user.orgId)))
  /** Records an LDA Request the Admin sent by hand from a compose link. */
  .post("/lda-requests/:scribeId/mark-sent", requireManager("edit_directory"), async (c) => {
    const orgId = c.var.user.orgId;
    const scribeId = c.req.param("scribeId");
    const s = await db(c.env.DB)
      .select({ id: schema.scribes.id })
      .from(schema.scribes)
      .where(and(eq(schema.scribes.id, scribeId), eq(schema.scribes.orgId, orgId)))
      .get();
    if (!s) return c.json({ error: "not_found" }, 404);
    await logLdaRequest(c.env, orgId, scribeId);
    return c.json({ ok: true });
  })

  // ---- Departures ("Leaving soon") ----
  .get("/departures", requireManager(), async (c) => {
    const days = z.coerce.number().int().min(1).max(365).default(90).parse(c.req.query("days") ?? undefined);
    return c.json(await getDepartures(c.env, c.var.user.orgId, days));
  });
