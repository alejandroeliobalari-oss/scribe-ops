/**
 * Error monitoring (PLA1, docs/adr/0016). Every unexpected API error and failed cron job is
 * logged (Workers Logs keeps the stack), counted in ops_errors, and raised to the senior roles:
 * a bell notification, plus an email to Settings > Security's alert address (or every Senior
 * Account Manager) when Google is connected. One alert per kind of failure every ALERT_EVERY_MS.
 * Messages are cut to their first line; request bodies are never stored (docs/adr/0004).
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, newId, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { sendEmail } from "../email/gmail";
import { getSecuritySettings } from "./settings";
import { orgRowsForRun } from "./org-batch";
import { alertStaff } from "../owner/alerts";

export const ALERT_EVERY_MS = 6 * 60 * 60 * 1000;

export interface ErrorReport {
  orgId?: string | null;
  /** e.g. "api POST /api/shifts/:id" or "cron assistant". */
  where: string;
  error: unknown;
}

/** Record ids look like "shf_3k9…"; blanked in stored messages, which may be shown to any org's senior roles. */
const ID_RE = /\b[a-z]{2,4}_[A-Za-z0-9_]{6,}\b/g;

export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return (raw.split("\n")[0] ?? raw).replace(ID_RE, "<id>").replace(/\S+@\S+\.\w+/g, "<email>").slice(0, 300);
}

/**
 * Same kind of failure = same signature: numbers and ids are blanked so "shift shf_123" and "shift shf_456" group.
 * The company is part of it, so one company's failures never land on another's row (docs/adr/0069).
 */
export async function errorSignature(where: string, message: string, orgId: string | null = null): Promise<string> {
  const norm = `${orgId ? `${orgId}|` : ""}${where}|${message.replace(ID_RE, "<id>").replace(/\d+/g, "#")}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(norm));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Records the failure and alerts if due. Never throws. */
export async function reportError(env: Bindings, r: ErrorReport, now = new Date()): Promise<void> {
  const message = errorMessage(r.error);
  console.error(JSON.stringify({ event: "roster_error", where: r.where, orgId: r.orgId ?? null, message }), r.error);
  try {
    const d = db(env.DB);
    const signature = await errorSignature(r.where, message, r.orgId ?? null);
    const at = now.toISOString();
    const row = await d
      .insert(schema.opsErrors)
      .values({ id: newId("err"), orgId: r.orgId ?? null, where: r.where.slice(0, 200), message, signature, firstAt: at, lastAt: at })
      .onConflictDoUpdate({ target: schema.opsErrors.signature, set: { count: sql`${schema.opsErrors.count} + 1`, lastAt: at, message } })
      .returning()
      .get();
    if (row.alertedAt && now.getTime() - Date.parse(row.alertedAt) < ALERT_EVERY_MS) return;
    // Claim the alert so two failing requests don't both send it.
    const claimed = await d
      .update(schema.opsErrors)
      .set({ alertedAt: at })
      .where(and(eq(schema.opsErrors.id, row.id), row.alertedAt ? eq(schema.opsErrors.alertedAt, row.alertedAt) : isNull(schema.opsErrors.alertedAt)))
      .returning({ id: schema.opsErrors.id });
    if (!claimed.length) return;
    await alert(env, { ...row, alertedAt: at });
  } catch (err) {
    console.error("reportError failed", err);
  }
}

async function alert(env: Bindings, e: typeof schema.opsErrors.$inferSelect): Promise<void> {
  // An error outside any company is Roster's to fix: tell staff (docs/adr/0071). Without a staff login anywhere, every company.
  const orgIds = e.orgId ? [e.orgId] : (await orgRowsForRun(env, "error-alerts")).map((o) => o.id);
  const title = `Roster error: ${e.where}`;
  const body = `${e.message}${e.count > 1 ? ` (${e.count} times so far)` : ""}`;
  if (!e.orgId) {
    const told = await alertStaff(env, {
      kind: "system_alert",
      title,
      body,
      dedupeKey: `err:${e.signature}:${e.alertedAt}`,
      email: [`Roster hit an error ${e.count > 1 ? `${e.count} times` : "once"} since ${e.firstAt}, outside any one company.`, "", `Where: ${e.where}`, `What: ${e.message}`, "", "Details are in Cloudflare (Workers & Pages > roster > Logs).", "You get at most one email per kind of error every 6 hours."].join("\n"),
    });
    if (told) return;
  }
  for (const orgId of orgIds) {
    await notify(env, { orgId, to: { roles: ["account_manager", "senior_chief"] }, kind: "system_alert", title, body, link: "/settings#security", dedupeKey: `err:${e.signature}:${e.alertedAt}` });
    try {
      const to = await alertRecipients(env, orgId);
      for (const addr of to) {
        await sendEmail(env, orgId, {
          to: addr,
          subject: title,
          body: [
            `Roster hit an error ${e.count > 1 ? `${e.count} times` : "once"} since ${e.firstAt}.`,
            "",
            `Where: ${e.where}`,
            `What: ${e.message}`,
            "",
            "Details are in Cloudflare (Workers & Pages > roster > Logs). Recent errors are under Settings > Security.",
            "You get at most one email per kind of error every 6 hours.",
          ].join("\n"),
        });
      }
    } catch (err) {
      // Google not connected or Gmail failed: the bell notification still went out.
      console.warn("error alert email not sent", errorMessage(err));
    }
  }
}

export async function alertRecipients(env: Bindings, orgId: string): Promise<string[]> {
  const d = db(env.DB);
  const settings = await getSecuritySettings(d, orgId);
  if (settings.alertEmail) return [settings.alertEmail];
  for (const role of ["account_manager", "senior_chief"] as const) {
    const rows = await d
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(and(eq(schema.users.orgId, orgId), inArray(schema.users.role, [role]), isNull(schema.users.removedAt)));
    if (rows.length) return rows.map((r) => r.email);
  }
  return [];
}

/** Runs a background job, reporting (not rethrowing) a failure. */
export async function guarded(env: Bindings, where: string, job: () => Promise<unknown>): Promise<void> {
  try {
    await job();
  } catch (err) {
    await reportError(env, { where, error: err });
  }
}
