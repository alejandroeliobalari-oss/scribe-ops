/**
 * deliver(): the one way the app sends email. Records every email in email_outbox,
 * sends it from the Admin's Gmail when Google is connected, and otherwise leaves it
 * as needs_manual so the Admin can open it as a prefilled Gmail draft (docs/adr/0005).
 * Automatic kinds also write automation_log when sent, for the metrics dashboard.
 */
import { and, eq } from "drizzle-orm";
import { gmailComposeUrl, type AutomationKind } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { GoogleNotConnectedError } from "../google/token";
import { emitLive } from "../live/hub";
import { sendEmail } from "./gmail";
import { recordActivity, SYSTEM } from "../activity/record";

export type OutboxKind = (typeof schema.emailOutbox.$inferInsert)["kind"];

export interface DeliverInput {
  orgId: string;
  kind: OutboxKind;
  to: string;
  toName?: string | null;
  subject: string;
  body: string;
  templateId?: string | null;
  subjectId?: string | null;
  /** Automatic emails pass a key so the same email is never sent twice. */
  dedupeKey?: string | null;
  sentBy?: string | null;
}

export interface DeliverResult {
  status: "sent" | "needs_manual" | "failed" | "skipped";
  outboxId: string | null;
  composeUrl: string;
  error: string | null;
}

const AUTOMATION_KIND: Partial<Record<OutboxKind, AutomationKind>> = {
  provider_notice: "provider_notice",
  shift_reminder: "shift_reminder",
  pickup_email: "pickup_email",
  scribe_shift_email: "pickup_email",
  rule_email: "provider_notice",
  provider_preview: "provider_preview",
  // booking_invite is logged when the Scribe books (routes/booking.ts), not when the link is emailed.
};

export async function deliver(env: Bindings, input: DeliverInput): Promise<DeliverResult> {
  const d = db(env.DB);
  const composeUrl = gmailComposeUrl(input.to, input.subject, input.body);
  const id = newId("eml");

  // Claim the dedupe key first: the unique index makes a second, concurrent attempt a no-op.
  const inserted = await d
    .insert(schema.emailOutbox)
    .values({
      id,
      orgId: input.orgId,
      kind: input.kind,
      toEmail: input.to,
      toName: input.toName ?? null,
      subject: input.subject,
      body: input.body,
      status: "needs_manual",
      templateId: input.templateId ?? null,
      subjectId: input.subjectId ?? null,
      dedupeKey: input.dedupeKey ?? null,
      sentBy: input.sentBy ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: schema.emailOutbox.id });
  if (!inserted[0]) return { status: "skipped", outboxId: null, composeUrl, error: "already sent" };

  let result: DeliverResult;
  try {
    const sent = await sendEmail(env, input.orgId, { to: input.to, toName: input.toName, subject: input.subject, body: input.body }, { fromCompany: input.kind !== "manual" });
    const sentAt = nowIso();
    await d.update(schema.emailOutbox).set({ status: "sent", gmailMessageId: sent.id, sentAt }).where(eq(schema.emailOutbox.id, id));
    const auto = AUTOMATION_KIND[input.kind];
    if (auto) await d.insert(schema.automationLog).values({ id: newId("aut"), orgId: input.orgId, kind: auto, subjectId: input.subjectId ?? null });
    result = { status: "sent", outboxId: id, composeUrl, error: null };
  } catch (err) {
    if (err instanceof GoogleNotConnectedError) {
      result = { status: "needs_manual", outboxId: id, composeUrl, error: err.message };
      await d.update(schema.emailOutbox).set({ error: err.message }).where(eq(schema.emailOutbox.id, id));
    } else {
      const message = err instanceof Error ? err.message.slice(0, 500) : String(err);
      console.error("email send failed", message);
      await d.update(schema.emailOutbox).set({ status: "failed", error: message }).where(eq(schema.emailOutbox.id, id));
      result = { status: "failed", outboxId: id, composeUrl, error: message };
    }
  }
  await emitLive(env, input.orgId, { entity: "email", id, op: "create" }).catch(() => undefined);
  // Automatic emails go in the Activity Log as the system's work (a user's sends are logged by the API).
  if (input.kind !== "manual" && !input.sentBy) {
    const outcome = result.status === "sent" ? "Emailed" : result.status === "needs_manual" ? "Queued an email (Gmail not connected) for" : "Could not email";
    await recordActivity(env, {
      orgId: input.orgId,
      actor: SYSTEM,
      action: `email.${input.kind}`,
      entityType: "email",
      entityId: id,
      summary: `${outcome} ${input.toName || input.to}`,
      subject: input.subject,
    });
  }
  return result;
}

/** Marks a needs_manual email as opened in Gmail by the Admin (or dismissed). */
export async function resolveManual(env: Bindings, orgId: string, id: string, status: "opened_manually" | "dismissed") {
  const res = await db(env.DB)
    .update(schema.emailOutbox)
    .set({ status, sentAt: status === "opened_manually" ? nowIso() : null })
    .where(and(eq(schema.emailOutbox.id, id), eq(schema.emailOutbox.orgId, orgId)))
    .returning({ id: schema.emailOutbox.id });
  return !!res[0];
}

/** Tries a needs_manual or failed email again through Gmail. */
export async function retryEmail(env: Bindings, orgId: string, id: string): Promise<DeliverResult | null> {
  const d = db(env.DB);
  const row = await d
    .select()
    .from(schema.emailOutbox)
    .where(and(eq(schema.emailOutbox.id, id), eq(schema.emailOutbox.orgId, orgId)))
    .get();
  if (!row) return null;
  const composeUrl = gmailComposeUrl(row.toEmail, row.subject, row.body);
  if (row.status === "sent" || row.status === "opened_manually") return { status: "skipped", outboxId: id, composeUrl, error: "already sent" };
  let result: DeliverResult;
  try {
    const sent = await sendEmail(env, orgId, { to: row.toEmail, toName: row.toName, subject: row.subject, body: row.body }, { fromCompany: row.kind !== "manual" });
    await d.update(schema.emailOutbox).set({ status: "sent", error: null, gmailMessageId: sent.id, sentAt: nowIso() }).where(eq(schema.emailOutbox.id, id));
    const auto = AUTOMATION_KIND[row.kind];
    if (auto) await d.insert(schema.automationLog).values({ id: newId("aut"), orgId, kind: auto, subjectId: row.subjectId });
    result = { status: "sent", outboxId: id, composeUrl, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 500) : String(err);
    const status = err instanceof GoogleNotConnectedError ? "needs_manual" : "failed";
    await d.update(schema.emailOutbox).set({ status, error: message }).where(eq(schema.emailOutbox.id, id));
    result = { status, outboxId: id, composeUrl, error: message };
  }
  await emitLive(env, orgId, { entity: "email", id, op: "update" }).catch(() => undefined);
  return result;
}
