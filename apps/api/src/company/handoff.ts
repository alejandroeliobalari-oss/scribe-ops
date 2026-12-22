/**
 * One-time codes for sign-in across addresses (docs/adr/0067). Short-lived, single use and
 * stored only as a SHA-256 hash, like sessions.
 *  - handoff: Google sign-in finished on the root address; the code starts a session on the
 *    company's own address (cookies stay per company address). Lives 60 seconds.
 *  - pick: one Google account belongs to several companies; the code (in a root-address cookie)
 *    remembers the verified identity while the person picks one. Lives 10 minutes.
 *  - signup: the same ticket for someone starting a company (docs/adr/0072), before any company
 *    exists. Lives an hour, so there is time to fill in the form.
 *  - support: Roster staff opening a company under a support grant (owner/support.ts). Lives 60 seconds.
 */
import { and, eq, isNull, lt, gt } from "drizzle-orm";
import { db, schema } from "../db/client";
import { newToken, sha256Hex } from "../auth/session";

export const HANDOFF_TTL_MS = 60_000;
export const PICK_TTL_MS = 10 * 60_000;
export const SIGN_UP_TTL_MS = 60 * 60_000;

type TicketKind = "pick" | "signup";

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

export async function createPick(DB: D1Database, identity: Identity, now = Date.now(), kind: TicketKind = "pick"): Promise<string> {
  const code = newToken();
  await db(DB).insert(schema.authHandoffs).values({ id: await sha256Hex(code), kind, identity, expiresAt: now + (kind === "pick" ? PICK_TTL_MS : SIGN_UP_TTL_MS) });
  return code;
}

/**
 * The identity behind a pick ticket, while it is unused and unexpired. Pick tickets belong to no
 * company yet (that's what the person is choosing), so they are found by their secret code alone.
 */
export async function readPick(DB: D1Database, code: string | undefined, now = Date.now(), kind: TicketKind = "pick"): Promise<Identity | null> {
  if (!code || code.length > 200) return null;
  const row = await db(DB)
    .select({ identity: schema.authHandoffs.identity })
    .from(schema.authHandoffs)
    .where(and(eq(schema.authHandoffs.id, await sha256Hex(code)), eq(schema.authHandoffs.kind, kind), isNull(schema.authHandoffs.usedAt), gt(schema.authHandoffs.expiresAt, now)))
    .get();
  return row?.identity ?? null;
}

/** Marks a ticket used. True for the one caller that used it, so a double press can't do the work twice. */
export async function usePick(DB: D1Database, code: string, now = Date.now()): Promise<boolean> {
  // By the ticket's secret code alone: a pick ticket has no company (see readPick).
  const id = await sha256Hex(code);
  return !!(await db(DB).update(schema.authHandoffs).set({ usedAt: now }).where(and(eq(schema.authHandoffs.id, id), isNull(schema.authHandoffs.usedAt))).returning({ id: schema.authHandoffs.id }).get());
}

/** Gives a ticket back when the work it was used for didn't happen. By its secret code alone, like usePick. */
export async function returnPick(DB: D1Database, code: string): Promise<void> {
  await db(DB).update(schema.authHandoffs).set({ usedAt: null }).where(eq(schema.authHandoffs.id, await sha256Hex(code)));
}

/** Drops codes that expired over a day ago (nightly ops). Every company's at once on purpose: it only deletes spent, expired codes. */
export async function purgeHandoffs(DB: D1Database, now = Date.now()): Promise<void> {
  await db(DB).delete(schema.authHandoffs).where(lt(schema.authHandoffs.expiresAt, now - 86_400_000));
}
