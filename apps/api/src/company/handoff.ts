/**
 * One-time codes for sign-in across addresses (docs/adr/0067). Short-lived, single use and
 * stored only as a SHA-256 hash, like sessions.
 *  - handoff: Google sign-in finished on the root address; the code starts a session on the
 *    company's own address (cookies stay per company address). Lives 60 seconds.
 *  - signup: the verified Google account of someone starting a company (docs/adr/0072), before any
 *    company exists. Lives an hour, so there is time to fill in the form.
 *  - support: Roster staff opening a company under a support grant (owner/support.ts). Lives 60 seconds.
 * (Pick your company and its "pick" tickets are gone: one email belongs to one company.)
 */
import { and, eq, isNull, lt, gt } from "drizzle-orm";
import { db, schema } from "../db/client";
import { newToken, sha256Hex } from "../auth/session";

export const HANDOFF_TTL_MS = 60_000;
export const SIGN_UP_TTL_MS = 60 * 60_000;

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

/** The verified Google account of someone starting a company, kept while they fill in the form (docs/adr/0072). */
export async function createSignUpTicket(DB: D1Database, identity: Identity, now = Date.now()): Promise<string> {
  const code = newToken();
  await db(DB).insert(schema.authHandoffs).values({ id: await sha256Hex(code), kind: "signup", identity, expiresAt: now + SIGN_UP_TTL_MS });
  return code;
}

/** Who a sign-up ticket is for, while it is unused and unexpired. There is no company yet, so it is found by its secret code alone. */
export async function readSignUpTicket(DB: D1Database, code: string | undefined, now = Date.now()): Promise<Identity | null> {
  if (!code || code.length > 200) return null;
  const row = await db(DB)
    .select({ identity: schema.authHandoffs.identity })
    .from(schema.authHandoffs)
    .where(and(eq(schema.authHandoffs.id, await sha256Hex(code)), eq(schema.authHandoffs.kind, "signup"), isNull(schema.authHandoffs.usedAt), gt(schema.authHandoffs.expiresAt, now)))
    .get();
  return row?.identity ?? null;
}

/** Marks a ticket used. True for the one caller that used it, so a double press can't do the work twice. */
export async function takeSignUpTicket(DB: D1Database, code: string, now = Date.now()): Promise<boolean> {
  const mine = and(eq(schema.authHandoffs.id, await sha256Hex(code)), eq(schema.authHandoffs.kind, "signup"), isNull(schema.authHandoffs.usedAt));
  return !!(await db(DB).update(schema.authHandoffs).set({ usedAt: now }).where(mine).returning({ id: schema.authHandoffs.id }).get());
}

/** Gives a ticket back when the company it was used for wasn't made. */
export async function returnSignUpTicket(DB: D1Database, code: string): Promise<void> {
  await db(DB).update(schema.authHandoffs).set({ usedAt: null }).where(and(eq(schema.authHandoffs.id, await sha256Hex(code)), eq(schema.authHandoffs.kind, "signup")));
}

/** Drops codes that expired over a day ago (nightly ops). Every company's at once on purpose: it only deletes spent, expired codes. */
export async function purgeHandoffs(DB: D1Database, now = Date.now()): Promise<void> {
  await db(DB).delete(schema.authHandoffs).where(lt(schema.authHandoffs.expiresAt, now - 86_400_000));
}
