/**
 * Email delivery status (COM8). Gmail accepts almost any address, so a typo in a Scribe's
 * personal email only shows up as a bounce in the Admin's inbox. Hourly, this reads recent
 * bounce messages (needs gmail.readonly, which the assistant already asks for), marks the
 * matching sent email "bounced", and tells the senior managers once per email.
 * Failed and never-sent emails are listed with bounces on Messages > Delivery.
 */
import { and, desc, eq, gte, inArray, or } from "drizzle-orm";
import { bounceError, bouncedRecipient, type DeliveryProblem } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { GoogleApiError, GoogleNotConnectedError, getGoogleConnection, googleFetch } from "../google/token";
import { emitLive } from "../live/hub";
import { notify, SENIOR_MANAGERS } from "./notify";
import { orgRowsForRun } from "../ops/org-batch";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
/** Bounce messages read per org per run (each is one Gmail request). */
const MAX_BOUNCES = 10;
/** How far back a bounce can match a sent email. */
const MATCH_DAYS = 4;

interface GmailMeta {
  id: string;
  snippet?: string;
  payload?: { headers?: { name: string; value: string }[] };
}

export async function checkBounces(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let found = 0;
  const orgs = await orgRowsForRun(env, "bounces");
  for (const org of orgs) {
    const conn = await getGoogleConnection(env, org.id);
    if (!conn?.scopes.includes("https://www.googleapis.com/auth/gmail.readonly")) continue;
    try {
      const q = encodeURIComponent("from:(mailer-daemon OR postmaster) newer_than:2d");
      const list = (await (await googleFetch(env, org.id, `${GMAIL}/messages?q=${q}&maxResults=${MAX_BOUNCES}`)).json()) as { messages?: { id: string }[] };
      // Address -> the start of its bounce message, which says why (CHT11).
      const failedTo = new Map<string, string>();
      for (const m of list.messages ?? []) {
        const meta = (await (
          await googleFetch(env, org.id, `${GMAIL}/messages/${m.id}?format=metadata&metadataHeaders=X-Failed-Recipients&metadataHeaders=Subject`)
        ).json()) as GmailMeta;
        const headers = Object.fromEntries((meta.payload?.headers ?? []).map((h) => [h.name, h.value]));
        const to = bouncedRecipient(headers, meta.snippet ?? "");
        if (to && !failedTo.has(to)) failedTo.set(to, meta.snippet ?? "");
      }
      if (!failedTo.size) continue;
      const since = new Date(now.getTime() - MATCH_DAYS * 86_400_000).toISOString();
      const hit: { id: string; to: string; toName: string | null }[] = [];
      for (const [to, snippet] of failedTo) {
        hit.push(
          ...(await d
            .update(schema.emailOutbox)
            .set({ status: "bounced", error: bounceError(snippet) })
            .where(
              and(
                eq(schema.emailOutbox.orgId, org.id),
                eq(schema.emailOutbox.status, "sent"),
                gte(schema.emailOutbox.createdAt, since),
                eq(schema.emailOutbox.toEmail, to),
              ),
            )
            .returning({ id: schema.emailOutbox.id, to: schema.emailOutbox.toEmail, toName: schema.emailOutbox.toName })),
        );
      }
      // One notification per address, however many emails to it bounced.
      const byAddress = new Map(hit.map((h) => [h.to, h]));
      for (const h of byAddress.values()) {
        found++;
        await notify(env, {
          orgId: org.id,
          to: SENIOR_MANAGERS,
          kind: "email_problem",
          title: `Email to ${h.toName || h.to} bounced`,
          body: `${h.to} may have a typo. Check it on Messages > Delivery.`,
          link: "/messages?tab=delivery",
          dedupeKey: `bounce:${h.to}:${now.toISOString().slice(0, 10)}`,
        });
      }
      if (hit.length) await emitLive(env, org.id, { entity: "email", id: "bounce", op: "update" });
    } catch (err) {
      if (err instanceof GoogleNotConnectedError || err instanceof GoogleApiError) continue;
      console.error("bounce check failed", err);
    }
  }
  return found;
}

/** Emails that didn't reach someone in the last 30 days, newest first, with whose address it was. */
export async function deliveryProblems(env: Bindings, orgId: string): Promise<DeliveryProblem[]> {
  const d = db(env.DB);
  const o = schema.emailOutbox;
  const rows = await d
    .select({ id: o.id, to: o.toEmail, toName: o.toName, subject: o.subject, status: o.status, error: o.error, createdAt: o.createdAt })
    .from(o)
    .where(and(eq(o.orgId, orgId), inArray(o.status, ["failed", "bounced", "needs_manual"]), gte(o.createdAt, new Date(Date.now() - 30 * 86_400_000).toISOString())))
    .orderBy(desc(o.createdAt))
    .limit(100);
  const emails = [...new Set(rows.map((r) => r.to.toLowerCase()))];
  const [scribes, providers] = emails.length
    ? await Promise.all([
        d
          .select({ id: schema.scribes.id, name: schema.scribes.name, personal: schema.scribes.personalEmail, work: schema.scribes.workEmail })
          .from(schema.scribes)
          .where(and(eq(schema.scribes.orgId, orgId), or(inArray(schema.scribes.personalEmail, emails), inArray(schema.scribes.workEmail, emails)))),
        d
          .select({ id: schema.providers.id, name: schema.providers.name, email: schema.providers.email })
          .from(schema.providers)
          .where(and(eq(schema.providers.orgId, orgId), inArray(schema.providers.email, emails))),
      ])
    : [[], []];
  const person = (to: string): DeliveryProblem["person"] => {
    const t = to.toLowerCase();
    const s = scribes.find((x) => x.personal?.toLowerCase() === t || x.work.toLowerCase() === t);
    if (s) return { type: "scribe", id: s.id, name: s.name };
    const p = providers.find((x) => x.email?.toLowerCase() === t);
    return p ? { type: "provider", id: p.id, name: p.name } : null;
  };
  return rows.map((r) => ({ ...r, status: r.status as DeliveryProblem["status"], person: person(r.to) }));
}
