/**
 * The inbox one person's email Task rules read (docs/adr/0037). Their own Gmail (read-only),
 * connected on first sign-in or in Settings > You; or, for the person who connected Google in Settings > Email,
 * that shared connection. Nothing read here is stored but message ids (docs/adr/0006).
 */
import { and, eq } from "drizzle-orm";
import { isManager } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { decryptSecret, encryptSecret, getGoogleAccessToken, googleClient, GoogleNotConnectedError } from "../google/token";
import { getBodyText, getHeaders, getHistoryId, listAddedSince, listMessageIds, type MessageHeaders } from "../assistant/gmail";

/**
 * One consent for each manager's own Google: read-only mail for Task rules, and read-only calendar
 * for today's meetings on Today (docs/adr/0038). People who connected before calendar was added
 * are asked again from Today.
 */
export const RULE_INBOX_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/calendar.readonly"] as const;

/** The Gmail reads the engine makes. A fake stands in for it in tests. */
export interface MailReader {
  /** Incremental sync: inbox messages added since a history id (throws GmailError 404 when it's too old). */
  addedSince(historyId: string): Promise<{ ids: string[]; historyId: string; calls: number }>;
  /** The mailbox's current history id. */
  historyId(): Promise<string>;
  /** Fallback: inbox messages received after a time, newest first. */
  list(afterUnix: number, max: number): Promise<string[]>;
  headers(id: string): Promise<MessageHeaders>;
  body(id: string): Promise<string>;
}

export interface RuleInbox {
  source: "own" | "shared";
  email: string;
  reader: MailReader;
}

export function gmailReader(token: () => Promise<string>): MailReader {
  return {
    addedSince: async (id) => listAddedSince(await token(), id),
    historyId: async () => getHistoryId(await token()),
    list: async (after, max) => listMessageIds(await token(), after, max),
    headers: async (id) => getHeaders(await token(), id),
    body: async (id) => getBodyText(await token(), id),
  };
}

async function ownAccessToken(env: Bindings, userId: string): Promise<string> {
  const d = db(env.DB);
  const t = schema.ruleInboxes;
  const row = await d.select().from(t).where(eq(t.userId, userId)).get();
  if (!row?.refreshTokenEnc) throw new GoogleNotConnectedError("Connect your Gmail in Settings > You.");
  if (row.accessToken && row.accessTokenExpiresAt && row.accessTokenExpiresAt - 60_000 > Date.now()) return row.accessToken;
  let tokens;
  try {
    tokens = await googleClient(env).refreshAccessToken(await decryptSecret(env, row.refreshTokenEnc));
  } catch (err) {
    console.error("task rules: gmail refresh failed", err);
    throw new GoogleNotConnectedError("Gmail access expired or was removed. Connect your Gmail again in Settings > You.");
  }
  const accessToken = tokens.accessToken();
  await d.update(t).set({ accessToken, accessTokenExpiresAt: tokens.accessTokenExpiresAt().getTime() }).where(eq(t.userId, userId));
  return accessToken;
}

/**
 * The Google account whose calendar Today reads for this person: their own connection, or the shared
 * one in Settings > Email when they are the one who connected it (it already has calendar access).
 */
export async function ownCalendarFor(env: Bindings, orgId: string, userId: string): Promise<{ email: string; token: () => Promise<string> } | null> {
  const which = await ruleInboxFor(env, orgId, userId);
  if (which?.source === "own") return { email: which.email, token: () => ownAccessToken(env, userId) };
  const shared = await db(env.DB).select().from(schema.googleConnections).where(eq(schema.googleConnections.orgId, orgId)).get();
  if (shared && shared.connectedBy === userId && shared.scopes.includes("calendar")) return { email: shared.email, token: () => getGoogleAccessToken(env, orgId) };
  return null;
}

/** Which inbox this person's email rules read, or null when there is none. */
export async function ruleInboxFor(env: Bindings, orgId: string, userId: string): Promise<{ source: "own" | "shared"; email: string } | null> {
  const d = db(env.DB);
  const own = await d
    .select({ email: schema.ruleInboxes.email, enc: schema.ruleInboxes.refreshTokenEnc })
    .from(schema.ruleInboxes)
    .where(and(eq(schema.ruleInboxes.userId, userId), eq(schema.ruleInboxes.orgId, orgId)))
    .get();
  if (own?.enc && own.email) return { source: "own", email: own.email };
  const shared = await d.select().from(schema.googleConnections).where(eq(schema.googleConnections.orgId, orgId)).get();
  if (shared && shared.connectedBy === userId && shared.scopes.includes("gmail.readonly")) return { source: "shared", email: shared.email };
  return null;
}

export async function openRuleInbox(env: Bindings, orgId: string, userId: string): Promise<RuleInbox | null> {
  const which = await ruleInboxFor(env, orgId, userId);
  if (!which) return null;
  let cached: string | null = null;
  const token = async () => (cached ??= which.source === "own" ? await ownAccessToken(env, userId) : await getGoogleAccessToken(env, orgId));
  return { ...which, reader: gmailReader(token) };
}

export async function saveOwnInbox(
  env: Bindings,
  input: { orgId: string; userId: string; email: string; refreshToken: string; accessToken: string; expiresAt: Date },
): Promise<void> {
  const now = new Date().toISOString();
  const values = {
    userId: input.userId,
    orgId: input.orgId,
    email: input.email,
    refreshTokenEnc: await encryptSecret(env, input.refreshToken),
    accessToken: input.accessToken,
    accessTokenExpiresAt: input.expiresAt.getTime(),
    // Start from now: rules never act on mail that arrived before the inbox was connected.
    cursor: Math.floor(Date.now() / 1000),
    historyId: null,
    lastError: null,
    connectedAt: now,
  };
  const { userId: _u, ...set } = values;
  await db(env.DB).insert(schema.ruleInboxes).values(values).onConflictDoUpdate({ target: schema.ruleInboxes.userId, set });
}

export async function disconnectOwnInbox(env: Bindings, orgId: string, userId: string): Promise<void> {
  const d = db(env.DB);
  const t = schema.ruleInboxes;
  const row = await d.select().from(t).where(and(eq(t.userId, userId), eq(t.orgId, orgId))).get();
  if (!row?.refreshTokenEnc) return;
  try {
    await googleClient(env).revokeToken(await decryptSecret(env, row.refreshTokenEnc));
  } catch (err) {
    console.warn("task rules: gmail revoke failed; forgetting it anyway", err);
  }
  await d.update(t).set({ email: null, refreshTokenEnc: null, accessToken: null, accessTokenExpiresAt: null, lastError: null }).where(eq(t.userId, userId));
}

/**
 * Ale (2026-12-18): managers connect their Gmail when they first sign in, not on the Task rules
 * page. True once per manager: when they have no inbox yet and haven't been asked. Asking leaves a
 * row behind, so declining Google's screen never loops; they can connect later in Settings > You.
 */
export async function askForGmailOnSignIn(env: Bindings, orgId: string, userId: string, role: string): Promise<boolean> {
  if (!isManager(role as never)) return false;
  const d = db(env.DB);
  const row = await d.select({ userId: schema.ruleInboxes.userId }).from(schema.ruleInboxes).where(eq(schema.ruleInboxes.userId, userId)).get();
  if (row) return false;
  await d.insert(schema.ruleInboxes).values({ userId, orgId }).onConflictDoNothing();
  return !(await ruleInboxFor(env, orgId, userId));
}
