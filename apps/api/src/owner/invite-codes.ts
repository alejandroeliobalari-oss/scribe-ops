/**
 * Invite codes: who may start a new company before sign-up opens to everyone (docs/adr/0071).
 * Roster staff make them in the owner console; sign-up (M4) checks one as it's typed with
 * checkInviteCode() and spends it with withInviteCode().
 */
import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { INVITE_ALPHABET, INVITE_LENGTH, formatInviteCode, normalizeInviteCode, type InviteCodeView, type InviteReason, type InviteStatus } from "@scribe-ops/shared";
import type { CreateCompanyResult } from "../company/service";
import { db, newId, schema } from "../db/client";

const codes = schema.inviteCodes;
const uses = schema.inviteCodeUses;
type CodeRow = typeof codes.$inferSelect;

export function newInviteCode(): string {
  let out = "";
  // Bytes past the last whole multiple of the alphabet are thrown away, so every letter is as likely.
  const limit = 256 - (256 % INVITE_ALPHABET.length);
  while (out.length < INVITE_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(INVITE_LENGTH * 2))) if (b < limit && out.length < INVITE_LENGTH) out += INVITE_ALPHABET[b % INVITE_ALPHABET.length];
  }
  return out;
}

export function inviteStatus(c: Pick<CodeRow, "revokedAt" | "expiresAt" | "uses" | "maxUses">, now = Date.now()): InviteStatus {
  if (c.revokedAt) return "revoked";
  if (c.uses >= c.maxUses) return "used";
  if (c.expiresAt !== null && c.expiresAt <= now) return "expired";
  return "ready";
}

function problem(c: CodeRow | undefined, email: string | undefined, now: number): InviteReason | null {
  if (!c) return "unknown";
  const status = inviteStatus(c, now);
  if (status !== "ready") return status;
  return email !== undefined && c.email && c.email !== email.trim().toLowerCase() ? "other_email" : null;
}

const find = async (DB: D1Database, code: string) => {
  const norm = normalizeInviteCode(code);
  return norm.length === INVITE_LENGTH ? await db(DB).select().from(codes).where(eq(codes.code, norm)).get() : undefined;
};

/** Whether a code would work, for the sign-up form. Changes nothing. Leave `email` out before the person has signed in. */
export async function checkInviteCode(DB: D1Database, code: string, email?: string, now = Date.now()): Promise<{ ok: true; id: string } | { ok: false; reason: InviteReason }> {
  const row = await find(DB, code);
  const reason = problem(row, email, now);
  return reason ? { ok: false, reason } : { ok: true, id: row!.id };
}

/**
 * Runs `create` with one use of the code taken. The use is taken in a single UPDATE that checks it
 * again, so two people can't both spend the last one. If `create` fails the use is given back;
 * if it works, the sign-up is linked to the new company.
 */
export async function withInviteCode(
  DB: D1Database,
  code: string,
  who: { email: string; companyName: string },
  create: () => Promise<CreateCompanyResult>,
  now = Date.now(),
): Promise<CreateCompanyResult | { ok: false; reason: `invite_${InviteReason}` }> {
  const d = db(DB);
  const email = who.email.trim().toLowerCase();
  const row = await find(DB, code);
  const reason = problem(row, email, now);
  if (!row || reason) return { ok: false, reason: `invite_${reason ?? "unknown"}` };
  const taken = await d
    .update(codes)
    .set({ uses: sql`${codes.uses} + 1` })
    .where(and(eq(codes.id, row.id), isNull(codes.revokedAt), lt(codes.uses, codes.maxUses), or(isNull(codes.expiresAt), gt(codes.expiresAt, now))))
    .returning({ id: codes.id });
  if (!taken.length) return { ok: false, reason: `invite_${problem(await find(DB, code), email, now) ?? "used"}` };

  const useId = newId("inu");
  const giveBack = () => d.batch([d.update(codes).set({ uses: sql`max(${codes.uses} - 1, 0)` }).where(eq(codes.id, row.id)), d.delete(uses).where(eq(uses.id, useId))]);
  let made: CreateCompanyResult;
  try {
    await d.insert(uses).values({ id: useId, codeId: row.id, email, companyName: who.companyName.trim().slice(0, 120), createdAt: new Date(now).toISOString() });
    made = await create();
  } catch (err) {
    await giveBack();
    throw err;
  }
  if (!made.ok) {
    await giveBack();
    return made;
  }
  await d.update(uses).set({ orgId: made.orgId }).where(eq(uses.id, useId));
  return made;
}

// ---- The owner console's side ---------------------------------------------------

export function inviteView(c: CodeRow, root: string, now = Date.now()): InviteCodeView {
  const code = formatInviteCode(c.code);
  return {
    id: c.id,
    code,
    link: `${root}/start?code=${code}`,
    note: c.note,
    email: c.email,
    maxUses: c.maxUses,
    uses: c.uses,
    status: inviteStatus(c, now),
    expiresAt: c.expiresAt === null ? null : new Date(c.expiresAt).toISOString(),
    createdBy: c.createdByEmail,
    createdAt: c.createdAt,
  };
}

export async function createInviteCode(DB: D1Database, input: { note?: string | null; email?: string | null; maxUses: number; days: number | null; createdByEmail: string }, now = Date.now()): Promise<CodeRow> {
  return db(DB)
    .insert(codes)
    .values({
      id: newId("inv"),
      code: newInviteCode(),
      note: input.note?.trim() || null,
      email: input.email?.trim().toLowerCase() || null,
      maxUses: input.maxUses,
      expiresAt: input.days === null ? null : now + input.days * 86_400_000,
      createdByEmail: input.createdByEmail,
      createdAt: new Date(now).toISOString(),
    })
    .returning()
    .get();
}

export const listInviteCodes = (DB: D1Database): Promise<CodeRow[]> => db(DB).select().from(codes).orderBy(desc(codes.createdAt)).limit(200);

/** Turns a code off. Companies already made with it stay. Null when there is no such code. */
export async function revokeInviteCode(DB: D1Database, id: string, now = new Date()): Promise<CodeRow | null> {
  return (await db(DB).update(codes).set({ revokedAt: now.toISOString() }).where(and(eq(codes.id, id), isNull(codes.revokedAt))).returning().get()) ?? null;
}
