/**
 * One-time codes for sign-in across addresses (docs/adr/0067). Short-lived, single use and
 * stored only as a SHA-256 hash, like sessions.
 *  - handoff: Google sign-in finished on the root address; the code starts a session on the
 *    company's own address (cookies stay per company address). Lives 60 seconds.
 *  - support: Roster staff opening a company under a support grant (owner/support.ts). Lives 60 seconds.
 * (Pick your company and its "pick" tickets are gone: one email belongs to one company.)
 */
import { and, eq, isNull, lt, gt } from "drizzle-orm";
import { db, schema } from "../db/client";
import { newToken, sha256Hex } from "../auth/session";

export const HANDOFF_TTL_MS = 60_000;

export interface Identity {
  email: string;
  name: string;
  googleSub: string | null;
}

export async function createHandoff(DB: D1Database, input: { userId: string; orgId: string; next?: string | null }, now = Date.now()): Promise<string> {
  const code = newToken();
  await db(DB).insert(schema.authHandoffs).values({ id: await sha256Hex(code), kind: "handoff", userId: input.userId, orgId: input.orgId, next: input.next ?? null, expiresAt: now + HANDOFF_TTL_MS });
  return code;
}

/**
 * Uses a handoff code once, on the address of `orgId`. Returns the user to sign in, or null when
 * the code is unknown, used, expired or for another company (which leaves it unused). The used
 * mark is set in the same statement that checks it, so two tabs racing with one code can't both win.
 */
export async function redeemHandoff(DB: D1Database, code: string, orgId: string, now = Date.now()): Promise<{ userId: string; next: string | null } | null> {
  if (!code || code.length > 200) return null;
  const id = await sha256Hex(code);
  const row = await db(DB)
    .update(schema.authHandoffs)
    .set({ usedAt: now })
    .where(and(eq(schema.authHandoffs.id, id), eq(schema.authHandoffs.kind, "handoff"), eq(schema.authHandoffs.orgId, orgId), isNull(schema.authHandoffs.usedAt), gt(schema.authHandoffs.expiresAt, now)))
    .returning({ userId: schema.authHandoffs.userId, orgId: schema.authHandoffs.orgId, next: schema.authHandoffs.next })
    .get();
  if (!row || !row.userId || row.orgId !== orgId) return null;
  return { userId: row.userId, next: row.next };
}

/** Drops codes that expired over a day ago (nightly ops). Every company's at once on purpose: it only deletes spent, expired codes. */
export async function purgeHandoffs(DB: D1Database, now = Date.now()): Promise<void> {
  await db(DB).delete(schema.authHandoffs).where(lt(schema.authHandoffs.expiresAt, now - 86_400_000));
}
