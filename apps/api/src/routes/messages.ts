/**
 * Messages (workstream 6), the managers' side. Mounted at /api/messages:
 *   GET  /settings                    Settings > Notifications and messaging
 *   PUT  /settings                    (settings permission)
 *   GET  /clinic-contacts             Clinic Contacts for every Site
 *   POST /clinic-contacts             (edit_directory)
 *   PATCH/DELETE /clinic-contacts/:id (edit_directory)
 *   POST /segments/preview            { segment } -> who it reaches
 *   POST /segments/send               { segment, subject, body } -> one email per Scribe
 *   GET  /notices                     Notices with acknowledgement counts
 *   POST /notices                     { title, body, segment, requireAck }
 *   GET  /notices/:id/acks            who acknowledged and who hasn't
 *   POST /notices/:id/remind          nudge everyone who hasn't acknowledged
 *   POST /notices/:id/archive
 *   GET  /reminders                   my pending send-later Announcement reminders
 *   POST /reminders                   { shiftIds, remindAt, note? }
 *   DELETE /reminders/:id
 *   GET  /delivery                    emails that bounced, failed or still wait to be sent
 *
 * Chief Scribes may only message their own Divisions (docs/adr/0011).
 */
import { Hono } from "hono";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import {
  AnnouncementReminderInput,
  ClinicContactInput,
  MessagingSettings,
  NoticeInput,
  Segment,
  SegmentMessageInput,
  type AnnouncementReminder,
  type ClinicContact,
  type MessagingSettingsView,
  type NoticeAckList,
  type NoticeView,
  type SegmentPreview,
  type SegmentSendResult,
} from "@scribe-ops/shared";
import { z } from "zod";
import { requireAdmin, requireManager, requireUser } from "../auth/session";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";
import { setActivity } from "../activity/middleware";
import { deliver } from "../email/outbox";
import { deliveryProblems } from "../notifications/delivery";
import { assertNoPatientInfo } from "../notifications/guard";
import { notify } from "../notifications/notify";
import { resolveSegment, segmentAllowed, segmentLabel } from "../notifications/segments";
import { getMessagingSettings, saveMessagingSettings } from "../notifications/settings";
import { smsConfigured } from "../notifications/sms";
import { vapidFrom } from "../notifications/webpush";
import { whatsappConfigured } from "../whatsapp/business";
import { companyNumbers } from "../company/numbers";

const cc = schema.clinicContacts;
const nt = schema.notices;
const nr = schema.noticeRecipients;
const rem = schema.announcementReminders;

/** Segment Messages go out one Gmail send each; cap one request's worth. */
const MAX_SEGMENT_EMAILS = 40;

const forbidden = () => Response.json({ error: "forbidden_segment" }, { status: 403 });

export const messageRoutes = new Hono<AppEnv>()
  // ---- Settings ------------------------------------------------------------
  .get("/settings", requireAdmin(), async (c) => {
    const s = await getMessagingSettings(c.env, c.var.user.orgId);
    const own = await companyNumbers(c.env, c.var.user.orgId);
    const body: MessagingSettingsView = {
      ...s,
      pushConfigured: !!vapidFrom(c.env),
      smsConfigured: smsConfigured(c.env, s.smsProvider, own.smsNumber ?? c.env.SMS_FROM_NUMBER ?? null),
      whatsappConfigured: whatsappConfigured(c.env, own),
      whatsappWebhookUrl: `${c.env.API_URL.replace(/\/$/, "")}/webhooks/whatsapp`,
    };
    return c.json(body);
  })
  .put("/settings", requireManager("settings"), async (c) => {
    const input = MessagingSettings.parse(await c.req.json());
    await saveMessagingSettings(c.env, c.var.user.orgId, input);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "messaging", id: "settings", op: "update" }));
    return c.body(null, 204);
  })

  // ---- Clinic Contacts -----------------------------------------------------
  .get("/clinic-contacts", requireAdmin(), async (c) => {
    const rows: ClinicContact[] = await db(c.env.DB)
      .select({
        id: cc.id,
        siteId: cc.siteId,
        siteName: schema.sites.name,
        name: cc.name,
        title: cc.title,
        email: cc.email,
        phone: cc.phone,
        notifyCoverage: cc.notifyCoverage,
      })
      .from(cc)
      .innerJoin(schema.sites, eq(schema.sites.id, cc.siteId))
      .where(eq(cc.orgId, c.var.user.orgId))
      .orderBy(asc(schema.sites.name), asc(cc.name));
    return c.json(rows);
  })
  .post("/clinic-contacts", requireManager("edit_directory"), async (c) => {
    const input = ClinicContactInput.parse(await c.req.json());
    const { orgId } = c.var.user;
    const site = await db(c.env.DB).select({ id: schema.sites.id }).from(schema.sites).where(and(eq(schema.sites.id, input.siteId), eq(schema.sites.orgId, orgId))).get();
    if (!site) return c.json({ error: "not_found" }, 404);
    const row = { id: newId("ccn"), orgId, ...input, title: input.title ?? null, email: input.email ?? null, phone: input.phone ?? null };
    await db(c.env.DB).insert(cc).values(row);
    setActivity(c, { entityId: row.id, subject: input.name });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "clinic_contact", id: row.id, op: "create" }));
    return c.json(row, 201);
  })
  .patch("/clinic-contacts/:id", requireManager("edit_directory"), async (c) => {
    const input = ClinicContactInput.partial().parse(await c.req.json());
    const { orgId } = c.var.user;
    const id = c.req.param("id");
    if (input.siteId) {
      const site = await db(c.env.DB).select({ id: schema.sites.id }).from(schema.sites).where(and(eq(schema.sites.id, input.siteId), eq(schema.sites.orgId, orgId))).get();
      if (!site) return c.json({ error: "not_found" }, 404);
    }
    const res = await db(c.env.DB).update(cc).set(input).where(and(eq(cc.id, id), eq(cc.orgId, orgId))).returning();
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "clinic_contact", id, op: "update" }));
    return c.json(res[0]);
  })
  .delete("/clinic-contacts/:id", requireManager("edit_directory"), async (c) => {
    const { orgId } = c.var.user;
    const id = c.req.param("id");
    const res = await db(c.env.DB).delete(cc).where(and(eq(cc.id, id), eq(cc.orgId, orgId))).returning({ id: cc.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "clinic_contact", id, op: "delete" }));
    return c.body(null, 204);
  })

  // ---- Segment Messages (COM5) ---------------------------------------------
  .post("/segments/preview", requireAdmin(), async (c) => {
    const { segment } = z.object({ segment: Segment }).parse(await c.req.json());
    if (!segmentAllowed(c.var.user, segment)) return forbidden();
    const people = await resolveSegment(c.env, c.var.user.orgId, segment);
    const body: SegmentPreview = {
      count: people.length,
      noEmail: people.filter((p) => !p.personalEmail && !p.workEmail).map((p) => p.name),
      sample: people.slice(0, 8).map((p) => p.name),
    };
    return c.json(body);
  })
  .post("/segments/send", requireAdmin(), async (c) => {
    const input = SegmentMessageInput.parse(await c.req.json());
    if (!segmentAllowed(c.var.user, input.segment)) return forbidden();
    assertNoPatientInfo(input.subject, input.body);
    const { orgId, userId } = c.var.user;
    const people = await resolveSegment(c.env, orgId, input.segment);
    if (people.length > MAX_SEGMENT_EMAILS) return c.json({ error: "too_many", max: MAX_SEGMENT_EMAILS, count: people.length }, 409);
    const batch = newId("seg");
    const tally: SegmentSendResult = { sent: 0, queued: 0, failed: 0, skipped: 0 };
    for (const p of people) {
      // Scribes have no real work mailbox, so the personal email comes first.
      const to = p.personalEmail || p.workEmail;
      if (!to) {
        tally.skipped++;
        continue;
      }
      const first = p.name.trim().split(/\s+/)[0] ?? p.name;
      const res = await deliver(c.env, {
        orgId,
        kind: "segment_message",
        to,
        toName: p.name,
        subject: input.subject,
        body: input.body.replace(/\{\{\s*scribe\.first_name\s*\}\}/g, first).replace(/\{\{\s*scribe\.name\s*\}\}/g, p.name),
        subjectId: p.id,
        dedupeKey: `${batch}:${p.id}`,
        sentBy: userId,
      });
      if (res.status === "sent") tally.sent++;
      else if (res.status === "needs_manual") tally.queued++;
      else if (res.status === "failed") tally.failed++;
      else tally.skipped++;
    }
    setActivity(c, { entityType: "message", entityId: batch, summary: `Emailed ${people.length} scribes`, subject: await segmentLabel(c.env, orgId, input.segment) });
    return c.json(tally);
  })

  // ---- Notices (POR8) -------------------------------------------------------
  .get("/notices", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const rows = await d.select().from(nt).where(eq(nt.orgId, c.var.user.orgId)).orderBy(desc(nt.createdAt)).limit(50);
    const ids = rows.map((r) => r.id);
    const counts = ids.length
      ? await d
          .select({ id: nr.noticeId, total: count(), acked: count(nr.acknowledgedAt) })
          .from(nr)
          .where(inArray(nr.noticeId, ids))
          .groupBy(nr.noticeId)
      : [];
    const by = new Map(counts.map((r) => [r.id, r]));
    const body: NoticeView[] = rows.map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      requireAck: r.requireAck,
      audience: r.audience,
      createdAt: r.createdAt,
      createdBy: r.createdByName,
      archivedAt: r.archivedAt,
      recipients: by.get(r.id)?.total ?? 0,
      acknowledged: by.get(r.id)?.acked ?? 0,
    }));
    return c.json(body);
  })
  .post("/notices", requireAdmin(), async (c) => {
    const input = NoticeInput.parse(await c.req.json());
    if (!segmentAllowed(c.var.user, input.segment)) return forbidden();
    assertNoPatientInfo(input.title, input.body);
    const { orgId, userId, name } = c.var.user;
    const d = db(c.env.DB);
    const people = await resolveSegment(c.env, orgId, input.segment);
    if (!people.length) return c.json({ error: "empty_segment" }, 409);
    // A linked Document centre entry (POR5, docs/adr/0027) must be this org's and not removed.
    if (input.documentId) {
      const doc = await d.select({ id: schema.portalDocuments.id }).from(schema.portalDocuments).where(and(eq(schema.portalDocuments.orgId, orgId), eq(schema.portalDocuments.id, input.documentId), isNull(schema.portalDocuments.archivedAt))).get();
      if (!doc) return c.json({ error: "not_found" }, 404);
    }
    const id = newId("ntc");
    const audience = await segmentLabel(c.env, orgId, input.segment);
    await d.insert(nt).values({ id, orgId, title: input.title, body: input.body, segment: input.segment, audience, requireAck: input.requireAck, documentId: input.documentId ?? null, createdBy: userId, createdByName: name });
    for (let i = 0; i < people.length; i += 30) {
      await d.insert(nr).values(people.slice(i, i + 30).map((p) => ({ noticeId: id, scribeId: p.id }))).onConflictDoNothing();
    }
    setActivity(c, { entityType: "message", entityId: id, summary: input.requireAck ? "Sent a notice to acknowledge" : "Sent a notice", subject: input.title });
    c.executionCtx.waitUntil(
      notify(c.env, {
        orgId,
        to: { scribeIds: people.map((p) => p.id) },
        kind: "notice",
        title: input.requireAck ? `Please read and acknowledge: ${input.title}` : input.title,
        body: input.body.slice(0, 160),
        link: "/?notice=" + id,
        dedupeKey: `notice:${id}`,
      }),
    );
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "notice", id, op: "create" }));
    return c.json({ id, recipients: people.length }, 201);
  })
  .get("/notices/:id/acks", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const notice = await d.select({ id: nt.id }).from(nt).where(and(eq(nt.id, id), eq(nt.orgId, c.var.user.orgId))).get();
    if (!notice) return c.json({ error: "not_found" }, 404);
    const rows = await d
      .select({ scribeId: nr.scribeId, name: schema.scribes.name, at: nr.acknowledgedAt })
      .from(nr)
      .innerJoin(schema.scribes, eq(schema.scribes.id, nr.scribeId))
      .where(eq(nr.noticeId, id))
      .orderBy(asc(schema.scribes.name));
    const body: NoticeAckList = {
      acknowledged: rows.filter((r) => r.at).map((r) => ({ scribeId: r.scribeId, name: r.name, at: r.at! })),
      pending: rows.filter((r) => !r.at).map((r) => ({ scribeId: r.scribeId, name: r.name })),
    };
    return c.json(body);
  })
  .post("/notices/:id/remind", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const notice = await d.select().from(nt).where(and(eq(nt.id, id), eq(nt.orgId, orgId))).get();
    if (!notice || !notice.requireAck || notice.archivedAt) return c.json({ error: "not_found" }, 404);
    const pending = await d.select({ scribeId: nr.scribeId }).from(nr).where(and(eq(nr.noticeId, id), isNull(nr.acknowledgedAt)));
    const sent = pending.length
      ? await notify(c.env, {
          orgId,
          to: { scribeIds: pending.map((p) => p.scribeId) },
          kind: "notice",
          title: `Reminder: please acknowledge "${notice.title}"`,
          body: null,
          link: "/?notice=" + id,
          dedupeKey: `notice-remind:${id}:${nowIso().slice(0, 13)}`,
        })
      : 0;
    setActivity(c, { entityType: "message", entityId: id, summary: "Reminded scribes to acknowledge a notice", subject: notice.title });
    return c.json({ reminded: sent });
  })
  .post("/notices/:id/archive", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const res = await db(c.env.DB).update(nt).set({ archivedAt: nowIso() }).where(and(eq(nt.id, id), eq(nt.orgId, c.var.user.orgId))).returning({ title: nt.title });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityType: "message", entityId: id, summary: "Archived a notice", subject: res[0].title });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "notice", id, op: "update" }));
    return c.body(null, 204);
  })

  // ---- Send-later Announcement reminders (COM9) ------------------------------
  .get("/reminders", requireAdmin(), async (c) => {
    const rows = await db(c.env.DB)
      .select()
      .from(rem)
      .where(and(eq(rem.orgId, c.var.user.orgId), eq(rem.userId, c.var.user.userId), isNull(rem.sentAt)))
      .orderBy(asc(rem.remindAt));
    const body: AnnouncementReminder[] = rows.map((r) => ({ id: r.id, shiftIds: r.shiftIds, remindAt: r.remindAt, note: r.note, sentAt: r.sentAt, createdAt: r.createdAt }));
    return c.json(body);
  })
  .post("/reminders", requireAdmin(), async (c) => {
    const input = AnnouncementReminderInput.parse(await c.req.json());
    const { orgId, userId } = c.var.user;
    const remindAt = new Date(input.remindAt);
    if (remindAt.getTime() < Date.now() - 60_000 || remindAt.getTime() > Date.now() + 14 * 86_400_000) return c.json({ error: "bad_time" }, 400);
    const valid = await db(c.env.DB)
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(and(eq(schema.shifts.orgId, orgId), inArray(schema.shifts.id, input.shiftIds)));
    if (!valid.length) return c.json({ error: "not_found" }, 404);
    const row = { id: newId("arm"), orgId, userId, shiftIds: valid.map((v) => v.id), remindAt: remindAt.toISOString(), note: input.note ?? null };
    await db(c.env.DB).insert(rem).values(row);
    setActivity(c, { entityType: "open_shift", entityId: row.id, summary: "Set a reminder to send an Announcement" });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "messaging", id: row.id, op: "create" }));
    return c.json(row, 201);
  })
  .delete("/reminders/:id", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .delete(rem)
      .where(and(eq(rem.id, id), eq(rem.userId, c.var.user.userId), isNull(rem.sentAt)))
      .returning({ id: rem.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "messaging", id, op: "delete" }));
    return c.body(null, 204);
  })

  // ---- Delivery problems (COM8) ----------------------------------------------
  .get("/delivery", requireAdmin(), async (c) => c.json(await deliveryProblems(c.env, c.var.user.orgId)));

/**
 * Notices, the Scribe's side. Mounted at /api/notices:
 *   GET  /mine        my Notices from the last 60 days, unacknowledged ones first
 *   POST /:id/ack     "I've read this"
 */
export const myNoticeRoutes = new Hono<AppEnv>()
  .use("*", requireUser())
  .get("/mine", async (c) => {
    const { scribeId } = c.var.user;
    if (!scribeId) return c.json([]);
    const rows = await db(c.env.DB)
      .select({
        id: nt.id,
        title: nt.title,
        body: nt.body,
        requireAck: nt.requireAck,
        createdAt: nt.createdAt,
        acknowledgedAt: nr.acknowledgedAt,
        documentId: schema.portalDocuments.id,
        documentTitle: schema.portalDocuments.title,
      })
      .from(nr)
      .innerJoin(nt, eq(nt.id, nr.noticeId))
      .leftJoin(schema.portalDocuments, and(eq(schema.portalDocuments.id, nt.documentId), isNull(schema.portalDocuments.archivedAt)))
      .where(and(eq(nr.scribeId, scribeId), isNull(nt.archivedAt), isNotNull(nt.createdAt)))
      .orderBy(desc(nt.createdAt))
      .limit(30);
    const cutoff = new Date(Date.now() - 60 * 86_400_000).toISOString();
    return c.json(
      rows
        .filter((r) => r.createdAt >= cutoff || (r.requireAck && !r.acknowledgedAt))
        .map(({ documentId, documentTitle, ...r }) => ({ ...r, document: documentId && documentTitle ? { id: documentId, title: documentTitle } : null }))
        .sort((a, b) => Number(!!a.acknowledgedAt || !a.requireAck) - Number(!!b.acknowledgedAt || !b.requireAck)),
    );
  })
  .post("/:id/ack", async (c) => {
    const { scribeId, orgId } = c.var.user;
    if (!scribeId) return c.json({ error: "not_a_scribe" }, 403);
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(nr)
      .set({ acknowledgedAt: nowIso() })
      .where(and(eq(nr.noticeId, id), eq(nr.scribeId, scribeId), isNull(nr.acknowledgedAt)))
      .returning({ id: nr.noticeId });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityType: "message", entityId: id, summary: "Acknowledged a notice" });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "notice", id, op: "update" }));
    return c.body(null, 204);
  });
