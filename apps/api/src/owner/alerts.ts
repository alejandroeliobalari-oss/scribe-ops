/**
 * App-wide alerts (a job that stopped, an error outside any company, Cloudflare's daily limits) go to
 * Roster staff, not to every company (docs/adr/0071). Staff have no inbox of their own: each gets
 * a bell notification in the first company they manage, plus an email when asked, sent through that
 * company's Google connection. Everything also stays on the console's Health page.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { MANAGER_ROLES, type NotificationKind } from "@scribe-ops/shared";
import { inActiveCompany } from "../company/active";
import { db, schema } from "../db/client";
import { sendEmail } from "../email/gmail";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { ownerUrl, staffEmails } from "./staff";

export interface StaffAlert {
  kind: NotificationKind;
  title: string;
  body: string;
  dedupeKey: string;
  /** Also email it, in these words. */
  email?: string;
}

/** Tells staff. False when no staff member has a login in any company: the caller then alerts the companies, so nothing is lost. */
export async function alertStaff(env: Bindings, a: StaffAlert): Promise<boolean> {
  const emails = staffEmails(env);
  if (!emails.length) return false;
  const u = schema.users;
  // Across companies on purpose: staff are found by email, wherever they have a manager login.
  const rows = await db(env.DB)
    .select({ id: u.id, orgId: u.orgId, email: u.email })
    .from(u)
    .where(and(inArray(u.email, emails), inArray(u.role, [...MANAGER_ROLES]), isNull(u.removedAt), inActiveCompany(u.orgId)))
    .orderBy(asc(u.createdAt), asc(u.id));
  const first = [...new Map(rows.reverse().map((r) => [r.email, r])).values()];
  for (const r of first) {
    await notify(env, { orgId: r.orgId, to: { userIds: [r.id] }, kind: a.kind, title: a.title, body: a.body, link: "/owner/health", dedupeKey: a.dedupeKey, noCovers: true });
    if (!a.email) continue;
    try {
      await sendEmail(env, r.orgId, { to: r.email, subject: a.title, body: `${a.email}\n\n${ownerUrl(env)}/health` });
    } catch (err) {
      console.warn("staff alert email not sent", String(err).slice(0, 200));
    }
  }
  return first.length > 0;
}
