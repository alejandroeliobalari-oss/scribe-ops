/**
 * Report a problem → the public feedback board (docs/adr/0055).
 *
 * Roster writes the AI scoped version, then sends one signed message to the board's intake
 * (roster-hq, a separate private repo and Worker). It never reads anything back. When the intake
 * can't be reached the report stays in problem_reports as pending and the hourly job tries again.
 *
 * Contract (agreed with roster-hq):
 *   POST FEEDBACK_INTAKE_URL, JSON FeedbackIntakePayload
 *   X-Roster-Timestamp: unix seconds
 *   X-Roster-Signature: "v1=" + hex HMAC-SHA256(FEEDBACK_INTAKE_SECRET, `${timestamp}.${rawBody}`)
 *   201 stored / 200 duplicate → sent; 400, 401, 413 → failed for good; anything else → retry.
 *
 * Never sent: the reporter's name, email or user id, and the screenshot.
 */
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { ProblemScoped, type FeedbackIntakePayload } from "@scribe-ops/shared";
import { AI_MODEL, readResponse, type AiRunner } from "../assistant/extract";
import { timed } from "../manager-ai/ask";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";

type Row = typeof schema.problemReports.$inferSelect;
export type SendOutcome = "sent" | "retry" | "failed";

/** Reports older than this stop being retried and are marked failed. */
export const BOARD_RETRY_DAYS = 14;
/** At most this many reports per hourly run (Workers' subrequest limit). */
const BATCH = 20;

const SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    problem: { type: "string" },
    change: { type: "string" },
    notIncluded: { type: "string" },
  },
  required: ["title", "problem", "change", "notIncluded"],
};

const SYSTEM = `You rewrite a report from a manager using Roster, a scheduling app for medical scribe teams, for a PUBLIC feedback board.
Write four short fields in plain English:
- title: at most 10 words, says what the report is about.
- problem: one or two sentences on what's wrong or missing today.
- change: what would change in Roster if this were done.
- notIncluded: what this report does NOT ask for, so the scope is clear. One sentence. Empty if nothing sensible.
Remove every person's name, every clinic, hospital, site or company name, and any phone number or email. Say "a scribe", "a provider", "a site" instead.
Never add facts that aren't in the report. No markdown.`;

/** The scoped version, or null when the AI is missing, slow or answers nonsense. */
export async function scopeReport(ai: AiRunner | null | undefined, r: { kind: "bug" | "idea"; text: string }): Promise<ProblemScoped | null> {
  if (!ai) return null;
  try {
    const out = await timed(
      ai.run(AI_MODEL, {
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `${r.kind === "bug" ? "Problem report" : "Idea"}:\n${r.text}` },
        ],
        response_format: { type: "json_schema", json_schema: SCHEMA },
        temperature: 0,
        max_tokens: 400,
      }),
      10_000,
    );
    const raw = readResponse(out) as Record<string, unknown> | null;
    if (!raw) return null;
    const clip = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
    const parsed = ProblemScoped.safeParse({ title: clip(raw.title, 120), problem: clip(raw.problem, 500), change: clip(raw.change, 800), notIncluded: clip(raw.notIncluded, 500) });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** "v1=" + hex HMAC-SHA256 of `${timestamp}.${body}`. */
export async function signIntake(secret: string, timestamp: number, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `v1=${hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`)))}`;
}

/** Sends one payload. Reads only the status code. */
export async function postToIntake(
  env: Pick<Bindings, "FEEDBACK_INTAKE_URL" | "FEEDBACK_INTAKE_SECRET">,
  payload: FeedbackIntakePayload,
  fetcher: typeof fetch = fetch,
  now = new Date(),
): Promise<{ outcome: SendOutcome; error: string | null }> {
  const url = env.FEEDBACK_INTAKE_URL;
  const secret = env.FEEDBACK_INTAKE_SECRET;
  if (!url || !secret) return { outcome: "retry", error: "not set up" };
  const body = JSON.stringify(payload);
  const ts = Math.floor(now.getTime() / 1000);
  try {
    const res = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-roster-timestamp": String(ts), "x-roster-signature": await signIntake(secret, ts, body), "user-agent": "roster-report-a-problem" },
      body,
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 200 || res.status === 201) return { outcome: "sent", error: null };
    if (res.status === 400 || res.status === 401 || res.status === 413) return { outcome: "failed", error: String(res.status) };
    return { outcome: "retry", error: String(res.status) };
  } catch (e) {
    return { outcome: "retry", error: e instanceof Error ? e.name : "network" };
  }
}

/** Writes the scoped version if it isn't there yet, sends, and records the result. */
export async function deliverReport(env: Bindings, d: DB, row: Row, fetcher: typeof fetch = fetch, now = new Date()): Promise<SendOutcome> {
  let scoped: ProblemScoped | null = null;
  if (row.scoped) {
    try {
      const p = ProblemScoped.safeParse(JSON.parse(row.scoped));
      scoped = p.success ? p.data : null;
    } catch {
      scoped = null;
    }
  } else {
    scoped = await scopeReport(env.AI, row);
    if (scoped) await d.update(schema.problemReports).set({ scoped: JSON.stringify(scoped) }).where(eq(schema.problemReports.id, row.id));
  }
  const org = await d.select({ name: schema.orgs.name }).from(schema.orgs).where(eq(schema.orgs.id, row.orgId)).get();
  const payload: FeedbackIntakePayload = {
    version: 1,
    reportId: row.id,
    company: { id: row.orgId, name: org?.name ?? "" },
    kind: row.kind,
    original: row.text,
    scoped,
    page: row.page,
    device: row.device,
    sentAt: row.createdAt,
  };
  const { outcome, error } = await postToIntake(env, payload, fetcher, now);
  await d
    .update(schema.problemReports)
    .set({
      boardStatus: outcome === "retry" ? "pending" : outcome,
      boardAttempts: row.boardAttempts + 1,
      boardSentAt: outcome === "sent" ? now.toISOString() : null,
      boardError: error,
    })
    .where(eq(schema.problemReports.id, row.id));
  return outcome;
}

/** Hourly: sends pending reports again, oldest first; gives up after BOARD_RETRY_DAYS. */
export async function retryFeedbackReports(env: Bindings, now = new Date(), fetcher: typeof fetch = fetch): Promise<{ sent: number; failed: number; waiting: number }> {
  const d = db(env.DB);
  const cutoff = new Date(now.getTime() - BOARD_RETRY_DAYS * 86_400_000).toISOString();
  await d
    .update(schema.problemReports)
    .set({ boardStatus: "failed", boardError: `not sent in ${BOARD_RETRY_DAYS} days` })
    .where(and(eq(schema.problemReports.boardStatus, "pending"), lt(schema.problemReports.createdAt, cutoff)));
  const rows = await d
    .select()
    .from(schema.problemReports)
    .where(and(eq(schema.problemReports.boardStatus, "pending"), gte(schema.problemReports.createdAt, cutoff)))
    .orderBy(asc(schema.problemReports.createdAt))
    .limit(BATCH)
    .all();
  const tally = { sent: 0, failed: 0, waiting: 0 };
  if (rows.length && (!env.FEEDBACK_INTAKE_URL || !env.FEEDBACK_INTAKE_SECRET)) return { ...tally, waiting: rows.length };
  for (const row of rows) {
    const o = await deliverReport(env, d, row, fetcher, now);
    if (o === "sent") tally.sent++;
    else if (o === "failed") tally.failed++;
    else tally.waiting++;
  }
  return tally;
}
