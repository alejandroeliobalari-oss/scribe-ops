/**
 * Sends a notification beyond the bell: web push to each of the user's devices, email, and
 * (urgent only, opt-in) a text. Which channels each user gets is channelsFor() in
 * packages/shared/src/messaging.ts.
 *
 * Workers cap outgoing requests and D1 queries per invocation, so notify() sends the first
 * few jobs right away and queues the rest in notification_queue; the 5-minute cron drains it.
 */
import { inActiveCompany } from "../company/active";
import { and, asc, count, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { channelsFor, isLockedKind, quietUntil, shiftIdFromOpenKey, SMS_YES_LINE, type NotificationKind, type PushPayload } from "@scribe-ops/shared";
import { recordOffer } from "../shift-tools/sms-reply";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { deliver } from "../email/outbox";
import { getMessagingSettings, prefsFor } from "./settings";
import { sendSms, smsConfigured, smsText, toE164 } from "./sms";
import { sendPush, vapidFrom } from "./webpush";
import { orgZone } from "../org-zone";
import { companyAppUrl, companyIdentity } from "../company/identity";
import { smsFromNumber } from "../company/numbers";

export type Channel = "push" | "email" | "sms";
export interface Job {
  notificationId: string;
  channel: Channel;
  /** Held until then: quiet hours (EVE8). */
  notBefore?: string | null;
}

/** Jobs sent inside the request that raised them; the rest wait for the cron (at most 5 minutes). */
export const INLINE_JOBS = 12;
/** Jobs the cron sends per run. */
export const CRON_JOBS = 25;
const MAX_ATTEMPTS = 3;

type NotificationRow = typeof schema.notifications.$inferSelect;

/** Works out each recipient's channels and sends (or queues) them. Never throws. */
export async function fanOut(env: Bindings, orgId: string, rows: NotificationRow[]): Promise<void> {
  try {
    if (!rows.length) return;
    // Quiet hours are wall-clock times in the company's zone (docs/adr/0068).
    const zone = await orgZone(db(env.DB), orgId);
    const settings = await getMessagingSettings(env, orgId);
    const prefs = await prefsFor(env, [...new Set(rows.map((r) => r.userId))]);
    const available = {
      push: !!vapidFrom(env),
      email: true,
      sms: settings.smsOn && smsConfigured(env, settings.smsProvider, await smsFromNumber(env, orgId)),
    };
    const jobs: Job[] = [];
    const held: Job[] = [];
    const at = new Date();
    for (const r of rows) {
      const p = prefs.get(r.userId)!;
      // Quiet hours (EVE8): phone notifications wait until they end, unless urgent.
      const quiet = r.urgent || isLockedKind(r.kind as NotificationKind) ? null : quietUntil(p, at, zone);
      for (const ch of channelsFor(r.kind as NotificationKind, r.urgent, p, available)) {
        if (ch === "in_app") continue;
        if (ch === "push" && quiet) held.push({ notificationId: r.id, channel: ch, notBefore: quiet.toISOString() });
        else jobs.push({ notificationId: r.id, channel: ch });
      }
    }
    for (let i = 0; i < held.length; i += 10) {
      await db(env.DB)
        .insert(schema.notificationQueue)
        .values(held.slice(i, i + 10).map((j) => ({ id: newId("nq"), orgId, notificationId: j.notificationId, channel: j.channel, notBefore: j.notBefore ?? null })));
    }
    if (!jobs.length) return;
    // Urgent texts and pushes go first so they never wait for the cron behind routine email.
    const rank = (j: Job) => (j.channel === "email" ? 1 : 0) + (rows.find((r) => r.id === j.notificationId)?.urgent ? 0 : 2);
    jobs.sort((a, b) => rank(a) - rank(b));
    const now = jobs.slice(0, INLINE_JOBS);
    const later = jobs.slice(INLINE_JOBS);
    for (let i = 0; i < later.length; i += 10) {
      await db(env.DB)
        .insert(schema.notificationQueue)
        .values(later.slice(i, i + 10).map((j) => ({ id: newId("nq"), orgId, notificationId: j.notificationId, channel: j.channel })));
    }
    await runJobs(env, now);
  } catch (err) {
    console.error("notification fan-out failed", err);
  }
}

/** Cron: sends queued jobs, oldest first. */
export async function drainQueue(env: Bindings): Promise<{ sent: number; failed: number }> {
  const d = db(env.DB);
  const q = schema.notificationQueue;
  const due = or(isNull(q.notBefore), lte(q.notBefore, new Date().toISOString()));
  const rows = await d.select().from(q).where(and(lt(q.attempts, MAX_ATTEMPTS), due, inActiveCompany(q.orgId))).orderBy(asc(q.createdAt)).limit(CRON_JOBS);
  if (!rows.length) return { sent: 0, failed: 0 };
  const results = await runJobs(env, rows.map((r) => ({ notificationId: r.notificationId, channel: r.channel })));
  let sent = 0;
  let failed = 0;
  for (const [i, r] of rows.entries()) {
    const res = results[i]!;
    if (res.ok) {
      sent++;
      await d.delete(q).where(eq(q.id, r.id));
    } else {
      failed++;
      await d.update(q).set({ attempts: r.attempts + 1, lastError: res.error.slice(0, 300) }).where(eq(q.id, r.id));
    }
  }
  // Give up on jobs that failed three times, and on anything older than a day (quiet hours never hold one that long).
  await d.delete(q).where(sql`${q.attempts} >= ${MAX_ATTEMPTS} OR ${q.createdAt} < ${new Date(Date.now() - 86_400_000).toISOString()}`);
  return { sent, failed };
}

type JobResult = { ok: true } | { ok: false; error: string };

/** Sends jobs with as few queries as possible: everything they need is loaded up front. */
export async function runJobs(env: Bindings, jobs: Job[]): Promise<JobResult[]> {
  if (!jobs.length) return [];
  const d = db(env.DB);
  const n = schema.notifications;
  const ids = [...new Set(jobs.map((j) => j.notificationId))];
  const notes = await d.select().from(n).where(inArray(n.id, ids));
  const byId = new Map(notes.map((r) => [r.id, r]));
  const userIds = [...new Set(notes.map((r) => r.userId))];
  if (!userIds.length) return jobs.map(() => ({ ok: false, error: "notification gone" }));
  const orgId = notes[0]!.orgId;

  const needs = (ch: Channel) => jobs.some((j) => j.channel === ch);
  const [subs, unread, people, settings, prefs] = await Promise.all([
    needs("push") ? d.select().from(schema.pushSubscriptions).where(inArray(schema.pushSubscriptions.userId, userIds)) : [],
    needs("push")
      ? d.select({ userId: n.userId, c: count() }).from(n).where(and(inArray(n.userId, userIds), isNull(n.readAt))).groupBy(n.userId)
      : [],
    needs("email") || needs("sms")
      ? d
          .select({
            userId: schema.users.id,
            name: schema.users.name,
            email: schema.users.email,
            personalEmail: schema.scribes.personalEmail,
            phone: schema.scribes.phone,
            scribeId: schema.scribes.id,
          })
          .from(schema.users)
          .leftJoin(schema.scribes, eq(schema.scribes.userId, schema.users.id))
          .where(inArray(schema.users.id, userIds))
      : [],
    needs("sms") ? getMessagingSettings(env, orgId) : null,
    needs("sms") ? prefsFor(env, userIds) : null,
  ]);
  const unreadOf = new Map(unread.map((u) => [u.userId, u.c]));
  const personOf = new Map(people.map((p) => [p.userId, p]));
  const vapid = vapidFrom(env);
  const gone: string[] = [];
  const worked: string[] = [];

  const results: JobResult[] = [];
  for (const job of jobs) {
    const note = byId.get(job.notificationId);
    if (!note) {
      results.push({ ok: false, error: "notification gone" });
      continue;
    }
    if (job.channel === "push") {
      const mine = subs.filter((s) => s.userId === note.userId);
      if (!vapid || !mine.length) {
        results.push({ ok: true }); // nothing to send to
        continue;
      }
      const payload: PushPayload = {
        id: note.id,
        kind: note.kind as NotificationKind,
        title: note.title,
        body: note.body,
        link: note.link,
        badge: unreadOf.get(note.userId) ?? 1,
        urgent: note.urgent,
        actions: note.readAt ? [] : (note.actions ?? []),
      };
      let anyOk = false;
      let lastErr = "";
      for (const s of mine) {
        const res = await sendPush(s, payload, vapid, { urgent: note.urgent, ttlSeconds: note.urgent ? 4 * 3600 : 24 * 3600 });
        if (res.ok) {
          anyOk = true;
          worked.push(s.id);
        } else {
          lastErr = res.error;
          if (res.gone) gone.push(s.id);
        }
      }
      results.push(anyOk || !lastErr ? { ok: true } : { ok: false, error: lastErr });
      continue;
    }
    const person = personOf.get(note.userId);
    if (job.channel === "email") {
      const to = person?.personalEmail || person?.email;
      if (!to) {
        results.push({ ok: true });
        continue;
      }
      const url = `${await companyAppUrl(env, note.orgId)}${note.link ?? "/"}`;
      const res = await deliver(env, {
        orgId: note.orgId,
        kind: "notification",
        to,
        toName: person?.name ?? null,
        subject: note.title,
        body: `${note.body ? `${note.body}\n\n` : ""}Open Roster: ${url}\n\nYou get these emails because you turned them on in Roster's notification settings.`,
        subjectId: note.id,
        dedupeKey: `ntf:${note.id}`,
      });
      results.push(res.status === "failed" ? { ok: false, error: res.error ?? "failed" } : { ok: true });
      continue;
    }
    // SMS
    const to = toE164(prefs?.get(note.userId)?.smsPhone) ?? toE164(person?.phone);
    const from = to && settings?.smsOn ? await smsFromNumber(env, note.orgId) : null;
    if (!to || !from || !settings?.smsProvider || !smsConfigured(env, settings.smsProvider, from)) {
      results.push({ ok: true });
      continue;
    }
    // Reply YES (COM6, docs/adr/0026): an Open Shift text can be answered to take the Shift.
    const offerShift = note.kind === "open_shift" && person?.scribeId ? shiftIdFromOpenKey(note.dedupeKey) : null;
    const company = await companyIdentity(env, note.orgId);
    const res = await sendSms(env, settings.smsProvider, from, to, smsText(company.name, note.title, note.body, note.link, company.appUrl, offerShift ? SMS_YES_LINE : undefined));
    if (res.ok && offerShift && person?.scribeId) await recordOffer(env, { orgId: note.orgId, scribeId: person.scribeId, userId: note.userId, shiftId: offerShift, phone: to, fromNumber: from });
    results.push(res.ok ? { ok: true } : { ok: false, error: res.error });
  }

  if (gone.length) await d.delete(schema.pushSubscriptions).where(inArray(schema.pushSubscriptions.id, gone));
  if (worked.length) await d.update(schema.pushSubscriptions).set({ lastSuccessAt: nowIso() }).where(inArray(schema.pushSubscriptions.id, [...new Set(worked)]));
  return results;
}
