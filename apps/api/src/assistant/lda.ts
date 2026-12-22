/**
 * Owned by workstream: AI assistant. LDA Requests: the automatic email asking each active
 * Scribe to confirm or update their Last Day Available. Replies come back through the inbox
 * reader as lda_update Suggestions.
 */
import { dateFormat } from "@scribe-ops/shared";
import { and, desc, eq } from "drizzle-orm";
import type { LdaRequestDue } from "@scribe-ops/shared";
import { getGoogleAccessToken, GoogleNotConnectedError } from "../google/token";
import { db, newId, schema } from "../db/client";
import type { Bindings } from "../env";
import { composeUrl, sendPlainEmail } from "./gmail";
import { getSettings, type AssistantSettingsRow } from "./settings";
import { addDays, dateIn, fillPlaceholders } from "./util";
import { orgZone } from "../org-zone";

export const DEFAULT_LDA_TEMPLATE = {
  subject: "Quick check: your last day available",
  body: `Hi {{scribe.name}},

We're planning the schedule and want to make sure we have your last day available (LDA) right. We currently have: {{scribe.lda}}.

Please reply to this email with your last day available, or let us know if you're not planning to leave. A one-line reply is fine.

Thank you!`,
};

export interface LdaState {
  lastDayAvailable: string | null;
  /** ISO datetime the Scribe last confirmed their LDA. */
  ldaConfirmedAt: string | null;
  /** Date (YYYY-MM-DD) of the last LDA Request sent to them. */
  lastSentOn: string | null;
}

/**
 * Why a Scribe is due an LDA Request today, or null.
 * - before_lda: their LDA is within `daysBefore` days and we haven't asked since that window opened.
 * - periodic: nothing sent or confirmed in the last `everyWeeks` weeks.
 * At most one request a day; none once the LDA has passed.
 */
export function ldaRequestReason(
  s: LdaState,
  settings: Pick<AssistantSettingsRow, "ldaRequestEveryWeeks" | "ldaRequestDaysBefore">,
  today: string,
): LdaRequestDue["reason"] | null {
  if (s.lastSentOn === today) return null;
  if (s.lastDayAvailable) {
    if (s.lastDayAvailable < today) return null;
    const windowOpens = addDays(s.lastDayAvailable, -settings.ldaRequestDaysBefore);
    if (today >= windowOpens && (!s.lastSentOn || s.lastSentOn < windowOpens)) return "before_lda";
  }
  const periodStart = addDays(today, -7 * settings.ldaRequestEveryWeeks);
  const confirmedOn = s.ldaConfirmedAt?.slice(0, 10) ?? null;
  const lastTouch = [s.lastSentOn, confirmedOn].filter(Boolean).sort().pop() ?? null;
  if (!lastTouch || lastTouch <= periodStart) return "periodic";
  return null;
}

async function template(env: Bindings, orgId: string) {
  const t = schema.emailTemplates;
  const row = await db(env.DB)
    .select({ subject: t.subject, body: t.body })
    .from(t)
    .where(and(eq(t.orgId, orgId), eq(t.systemKey, "lda_request")))
    .get();
  return row ?? DEFAULT_LDA_TEMPLATE;
}

function formatLda(lda: string | null): string {
  if (!lda) return "no last day on file";
  return dateFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${lda}T00:00:00Z`),
  );
}

export function renderLdaRequest(tpl: { subject: string; body: string }, scribe: { name: string; lastDayAvailable: string | null }) {
  const values = { "scribe.name": scribe.name.split(" ")[0] ?? scribe.name, "scribe.full_name": scribe.name, "scribe.lda": formatLda(scribe.lastDayAvailable) };
  return { subject: fillPlaceholders(tpl.subject, values), body: fillPlaceholders(tpl.body, values) };
}

/** Active Scribes due an LDA Request today. */
export async function findDue(env: Bindings, orgId: string, now = new Date()): Promise<LdaRequestDue[]> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const settings = await getSettings(env, orgId);
  const today = dateIn(now, zone);
  const scribes = await d
    .select()
    .from(schema.scribes)
    .where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.active, true)));
  const log = schema.automationLog;
  const sent = await d
    .select({ subjectId: log.subjectId, createdAt: log.createdAt })
    .from(log)
    .where(and(eq(log.orgId, orgId), eq(log.kind, "lda_request")))
    .orderBy(desc(log.createdAt));
  const lastSent = new Map<string, string>();
  for (const r of sent) if (r.subjectId && !lastSent.has(r.subjectId)) lastSent.set(r.subjectId, r.createdAt);

  const tpl = await template(env, orgId);
  const due: LdaRequestDue[] = [];
  for (const s of scribes) {
    const lastSentAt = lastSent.get(s.id) ?? null;
    const reason = ldaRequestReason(
      { lastDayAvailable: s.lastDayAvailable, ldaConfirmedAt: s.ldaConfirmedAt, lastSentOn: lastSentAt ? dateIn(new Date(lastSentAt), zone) : null },
      settings,
      today,
    );
    if (!reason) continue;
    const msg = renderLdaRequest(tpl, s);
    due.push({
      scribeId: s.id,
      name: s.name,
      personalEmail: s.personalEmail,
      lastDayAvailable: s.lastDayAvailable,
      lastSentAt,
      reason,
      composeUrl: s.personalEmail ? composeUrl(s.personalEmail, msg.subject, msg.body) : null,
    });
  }
  return due;
}

export async function logLdaRequest(env: Bindings, orgId: string, scribeId: string): Promise<void> {
  await db(env.DB).insert(schema.automationLog).values({ id: newId("aut"), orgId, kind: "lda_request", subjectId: scribeId });
}

export interface SendResult {
  sent: number;
  skippedNoEmail: number;
  failed: number;
  googleConnected: boolean;
}

/** Sends every due LDA Request from the Admin's Gmail. Without Gmail, sends nothing (the UI offers compose links). */
export async function sendDueLdaRequests(env: Bindings, orgId: string, now = new Date()): Promise<SendResult> {
  const result: SendResult = { sent: 0, skippedNoEmail: 0, failed: 0, googleConnected: true };
  const due = await findDue(env, orgId, now);
  if (!due.length) return result;
  let token: string;
  try {
    token = await getGoogleAccessToken(env, orgId);
  } catch (e) {
    if (e instanceof GoogleNotConnectedError) return { ...result, googleConnected: false };
    throw e;
  }
  const tpl = await template(env, orgId);
  for (const s of due) {
    if (!s.personalEmail) {
      result.skippedNoEmail++;
      continue;
    }
    const msg = renderLdaRequest(tpl, s);
    try {
      await sendPlainEmail(token, s.personalEmail, msg.subject, msg.body);
      await logLdaRequest(env, orgId, s.scribeId);
      result.sent++;
    } catch (e) {
      console.error("LDA Request send failed", s.scribeId, e);
      result.failed++;
    }
  }
  return result;
}
