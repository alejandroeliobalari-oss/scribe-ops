/**
 * Owned by workstream: AI assistant. The inbox reader: every few minutes, reads new Gmail
 * messages from known Providers and Scribes only, and turns each into pending Suggestions.
 * Mail from anyone else is skipped after reading its From header. Raw email text is never
 * stored (docs/adr/0006): processed_emails keeps the message id, suggestions keep a summary.
 */
import { and, desc, eq, gte, inArray, isNull, lt, or } from "drizzle-orm";
import { getGoogleAccessToken, GoogleNotConnectedError } from "../google/token";
import { db, newId, schema } from "../db/client";
import type { Bindings } from "../env";
import { emitLive } from "../live/hub";
import { MANAGERS, notify } from "../notifications/notify";
import { extractSuggestions, type AiRunner, type Draft, type Sender, type ShiftRef } from "./extract";
import { getBodyText, getHeaders, listMessageIds } from "./gmail";
import { cleanOutput } from "./scrub";
import { getSettings, updateSettings } from "./settings";
import { dateIn, shiftLabel } from "./util";
import { orgFlagOn } from "../ops/flags";
import { orgZone } from "../org-zone";
import { companyIdentity } from "../company/identity";

/** Upper bound per run, to keep each cron invocation short; the rest wait for the next run. */
export const MAX_MESSAGES_PER_RUN = 20;
const FIRST_RUN_LOOKBACK_S = 2 * 86_400;
const CURSOR_OVERLAP_S = 120;

export interface InboxResult {
  status: "ok" | "disabled" | "not_connected";
  read: number;
  ignored: number;
  suggestions: number;
  errors: number;
}

interface Directory {
  scribesByEmail: Map<string, typeof schema.scribes.$inferSelect>;
  providersByEmail: Map<string, typeof schema.providers.$inferSelect>;
}

async function loadDirectory(env: Bindings, orgId: string): Promise<Directory> {
  const d = db(env.DB);
  const scribes = await d.select().from(schema.scribes).where(eq(schema.scribes.orgId, orgId));
  const providers = await d.select().from(schema.providers).where(eq(schema.providers.orgId, orgId));
  const scribesByEmail = new Map<string, (typeof scribes)[number]>();
  for (const s of scribes) {
    for (const e of [s.personalEmail, s.workEmail]) if (e) scribesByEmail.set(e.toLowerCase(), s);
  }
  const providersByEmail = new Map<string, (typeof providers)[number]>();
  for (const p of providers) if (p.email) providersByEmail.set(p.email.toLowerCase(), p);
  return { scribesByEmail, providersByEmail };
}

async function shiftRefs(
  env: Bindings,
  orgId: string,
  where: { scribeId?: string; providerId?: string; status: "assigned" | "open"; siteIds?: string[] },
  now: Date,
): Promise<ShiftRef[]> {
  if (where.siteIds && !where.siteIds.length) return [];
  const sh = schema.shifts;
  const conds = [
    eq(sh.orgId, orgId),
    eq(sh.status, where.status),
    gte(sh.startsAt, new Date(now.getTime() - 12 * 3_600_000).toISOString()),
    lt(sh.startsAt, new Date(now.getTime() + 60 * 86_400_000).toISOString()),
  ];
  if (where.scribeId) conds.push(eq(sh.scribeId, where.scribeId));
  if (where.providerId) conds.push(eq(sh.providerId, where.providerId));
  if (where.siteIds) conds.push(inArray(sh.siteId, where.siteIds));
  const rows = await db(env.DB)
    .select({
      id: sh.id,
      startsAt: sh.startsAt,
      endsAt: sh.endsAt,
      siteName: schema.sites.name,
      timezone: schema.sites.timezone,
      providerName: schema.providers.name,
    })
    .from(sh)
    .innerJoin(schema.sites, eq(schema.sites.id, sh.siteId))
    .innerJoin(schema.providers, eq(schema.providers.id, sh.providerId))
    .where(and(...conds))
    .orderBy(sh.startsAt)
    .limit(30);
  return rows.map((r) => ({ id: r.id, label: shiftLabel(r) }));
}

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A Provider's Sites and current Regular Schedules, for "Read clinic schedule emails" (AI3). */
async function scheduleContext(env: Bindings, orgId: string, providerId: string, now: Date): Promise<{ sites: { id: string; name: string }[]; patterns: ShiftRef[] }> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const wp = schema.weeklyPatterns;
  const today = dateIn(now, zone);
  const [sites, patterns] = await Promise.all([
    d
      .select({ id: schema.sites.id, name: schema.sites.name })
      .from(schema.providerSites)
      .innerJoin(schema.sites, eq(schema.sites.id, schema.providerSites.siteId))
      .where(and(eq(schema.providerSites.providerId, providerId), eq(schema.sites.orgId, orgId))),
    d
      .select({ id: wp.id, weekdays: wp.weekdays, startTime: wp.startTime, endTime: wp.endTime, validFrom: wp.validFrom, validUntil: wp.validUntil, siteName: schema.sites.name })
      .from(wp)
      .innerJoin(schema.sites, eq(schema.sites.id, wp.siteId))
      .where(and(eq(wp.orgId, orgId), eq(wp.providerId, providerId), or(isNull(wp.validUntil), gte(wp.validUntil, today))))
      .limit(20),
  ]);
  return {
    sites,
    patterns: patterns.map((p) => ({
      id: p.id,
      label: `${p.weekdays.map((x) => DAY[x]).join(", ")} ${p.startTime}-${p.endTime} at ${p.siteName}, from ${p.validFrom}${p.validUntil ? ` until ${p.validUntil}` : ""}`,
    })),
  };
}

async function senderContext(env: Bindings, orgId: string, dir: Directory, email: string, now: Date): Promise<Sender | null> {
  const scribe = dir.scribesByEmail.get(email);
  if (scribe) {
    const d = db(env.DB);
    const log = schema.automationLog;
    const lastRequest = await d
      .select({ createdAt: log.createdAt })
      .from(log)
      .where(and(eq(log.orgId, orgId), eq(log.kind, "lda_request"), eq(log.subjectId, scribe.id)))
      .orderBy(desc(log.createdAt))
      .get();
    return {
      type: "scribe",
      scribeId: scribe.id,
      name: scribe.name,
      lastDayAvailable: scribe.lastDayAvailable,
      myShifts: await shiftRefs(env, orgId, { scribeId: scribe.id, status: "assigned" }, now),
      // Any Site: Site Training no longer limits pickups (approval checks In Training / On Probation).
      openShifts: await shiftRefs(env, orgId, { status: "open" }, now),
      ldaRequestSentRecently: !!lastRequest && now.getTime() - Date.parse(lastRequest.createdAt) < 21 * 86_400_000,
    };
  }
  const provider = dir.providersByEmail.get(email);
  if (provider) {
    return {
      type: "provider",
      providerId: provider.id,
      name: provider.name,
      email: provider.email,
      phone: provider.phone,
      upcomingShifts: await shiftRefs(env, orgId, { providerId: provider.id, status: "assigned" }, now),
      schedule: (await orgFlagOn(env, orgId, "clinic_schedule_emails")) ? await scheduleContext(env, orgId, provider.id, now) : undefined,
    };
  }
  return null;
}

/** When the AI can't read an email, the Admin still gets a nudge rather than silence. */
export function fallbackDraft(sender: Sender): Draft {
  const who = sender.name;
  return {
    summary: `Couldn't read the email from ${who} automatically; open it in Gmail`,
    rationale: "The assistant could not turn this email into a change.",
    confidence: 0,
    payload: {
      kind: "create_task",
      task: {
        title: `Read email from ${who}`,
        scribeId: sender.type === "scribe" ? sender.scribeId : null,
        providerId: sender.type === "provider" ? sender.providerId : null,
      },
    },
    scribeId: sender.type === "scribe" ? sender.scribeId : null,
    providerId: sender.type === "provider" ? sender.providerId : null,
  };
}

async function saveDrafts(env: Bindings, orgId: string, messageId: string, drafts: Draft[]): Promise<string[]> {
  const ids: string[] = [];
  for (const dr of drafts) {
    const id = newId("sug");
    const res = await db(env.DB)
      .insert(schema.suggestions)
      .values({
        id,
        orgId,
        kind: dr.payload.kind,
        summary: dr.summary,
        rationale: dr.rationale ?? null,
        payload: dr.payload as unknown as Record<string, unknown>,
        confidence: dr.confidence,
        gmailMessageId: messageId,
        scribeId: dr.scribeId,
        providerId: dr.providerId,
      })
      .onConflictDoNothing()
      .returning({ id: schema.suggestions.id });
    if (res[0]) ids.push(id);
  }
  return ids;
}

export async function processInbox(env: Bindings, orgId: string, ai: AiRunner, now = new Date()): Promise<InboxResult> {
  const zone = await orgZone(db(env.DB), orgId);
  const result: InboxResult = { status: "ok", read: 0, ignored: 0, suggestions: 0, errors: 0 };
  const settings = await getSettings(env, orgId);
  if (!settings.inboxEnabled) return { ...result, status: "disabled" };

  let token: string;
  try {
    token = await getGoogleAccessToken(env, orgId);
  } catch (e) {
    if (!(e instanceof GoogleNotConnectedError)) throw e;
    await updateSettings(env, orgId, { lastInboxRunAt: now.toISOString(), lastInboxError: "Gmail is not connected" });
    return { ...result, status: "not_connected" };
  }

  const runStartS = Math.floor(now.getTime() / 1000);
  const after = (settings.inboxCursor ?? runStartS - FIRST_RUN_LOOKBACK_S) - CURSOR_OVERLAP_S;
  try {
    const ids = await listMessageIds(token, after, 100);
    const d = db(env.DB);
    const done = ids.length
      ? new Set(
          (
            await d
              .select({ id: schema.processedEmails.gmailMessageId })
              .from(schema.processedEmails)
              .where(and(eq(schema.processedEmails.orgId, orgId), inArray(schema.processedEmails.gmailMessageId, ids)))
          ).map((r) => r.id),
        )
      : new Set<string>();
    // Gmail lists newest first; work oldest first so a capped run never skips older mail.
    const todo = ids.filter((id) => !done.has(id)).reverse();
    const batch = todo.slice(0, MAX_MESSAGES_PER_RUN);
    const dir = batch.length ? await loadDirectory(env, orgId) : null;

    for (const id of batch) {
      const h = await getHeaders(token, id);
      const sender = h.fromEmail && dir ? await senderContext(env, orgId, dir, h.fromEmail, now) : null;
      if (!sender) {
        await d.insert(schema.processedEmails).values({ gmailMessageId: id, orgId, outcome: "ignored" }).onConflictDoNothing();
        result.ignored++;
        continue;
      }
      result.read++;
      let drafts: Draft[];
      let outcome: "suggestions" | "ignored" | "error";
      try {
        const body = await getBodyText(token, id);
        drafts = await extractSuggestions(
          ai,
          sender,
          { subject: h.subject, body, receivedAt: h.receivedAt, today: dateIn(now, zone) },
          (await companyIdentity(env, orgId)).signInDomains,
        );
        outcome = drafts.length ? "suggestions" : "ignored";
      } catch (e) {
        console.error("assistant: could not read message", id, e instanceof Error ? e.message : e);
        drafts = [fallbackDraft(sender)];
        outcome = "error";
        result.errors++;
      }
      const saved = await saveDrafts(env, orgId, id, drafts);
      await d.insert(schema.processedEmails).values({ gmailMessageId: id, orgId, outcome }).onConflictDoNothing();
      result.suggestions += saved.length;
      for (const sid of saved) await emitLive(env, orgId, { entity: "suggestion", id: sid, op: "create" });
    }

    if (result.suggestions > 0)
      await notify(env, {
        orgId,
        to: MANAGERS,
        kind: "suggestions_ready",
        title: result.suggestions === 1 ? "1 new AI suggestion to review" : `${result.suggestions} new AI suggestions to review`,
        link: "/review",
        dedupeKey: `suggestions:${runStartS}`,
      });

    await updateSettings(env, orgId, {
      // Only move the cursor once everything up to now is handled.
      inboxCursor: todo.length > batch.length ? settings.inboxCursor ?? after : runStartS,
      lastInboxRunAt: now.toISOString(),
      lastInboxError: null,
    });
    return result;
  } catch (e) {
    await updateSettings(env, orgId, {
      lastInboxRunAt: now.toISOString(),
      lastInboxError: cleanOutput(e instanceof Error ? e.message : "Inbox check failed", 200) ?? "Inbox check failed",
    });
    throw e;
  }
}

/** Pending Suggestions about Shifts that already started, or older than 30 days, can no longer be acted on. */
export async function expireStaleSuggestions(env: Bindings, orgId: string, now = new Date()): Promise<number> {
  const d = db(env.DB);
  const t = schema.suggestions;
  const pending = await d.select().from(t).where(and(eq(t.orgId, orgId), eq(t.status, "pending")));
  const shiftIds = pending
    .map((s) => (s.payload as { shiftId?: string }).shiftId)
    .filter((x): x is string => typeof x === "string");
  const started = new Set(
    shiftIds.length
      ? (
          await d
            .select({ id: schema.shifts.id })
            .from(schema.shifts)
            .where(and(inArray(schema.shifts.id, shiftIds), lt(schema.shifts.startsAt, now.toISOString())))
        ).map((r) => r.id)
      : [],
  );
  const cutoff = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const stale = pending.filter((s) => {
    const shiftId = (s.payload as { shiftId?: string }).shiftId;
    return (shiftId && started.has(shiftId)) || s.createdAt < cutoff;
  });
  if (!stale.length) return 0;
  await d
    .update(t)
    .set({ status: "expired", decidedAt: now.toISOString() })
    .where(and(eq(t.orgId, orgId), inArray(t.id, stale.map((s) => s.id))));
  for (const s of stale) await emitLive(env, orgId, { entity: "suggestion", id: s.id, op: "update" });
  return stale.length;
}
