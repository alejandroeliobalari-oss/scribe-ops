/**
 * Google API access as the Admin (Gmail send/read, Calendar), docs/adr/0005.
 * Owned by the email workstream; the assistant workstream calls getGoogleAccessToken.
 *
 * One Google account per org, connected from Settings > Email. The refresh token is
 * stored AES-GCM encrypted with TOKEN_ENCRYPTION_KEY; access tokens are cached until
 * a minute before they expire.
 */
import { multiCompany, rootUrl } from "../company/address";
import { Google } from "arctic";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

/** Everything the app asks Google for in one consent. gmail.readonly is for the assistant (docs/adr/0006). */
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
  /** Read-only: Google Sheet sources for the Provider directory and Scribe roster (sheets/). */
  "https://www.googleapis.com/auth/spreadsheets.readonly",
  /** Only files Roster creates: "Open in Google Sheets" exports (export/sheets.ts). */
  "https://www.googleapis.com/auth/drive.file",
] as const;

export class GoogleNotConnectedError extends Error {
  constructor(message = "Google account not connected for email/calendar") {
    super(message);
    this.name = "GoogleNotConnectedError";
  }
}

/** One fixed address for Google (no wildcards): the root on a multi-company site (docs/adr/0067). */
export function googleConnectRedirectUri(env: Bindings): string {
  return `${multiCompany(env) ? rootUrl(env) : env.API_URL}/api/email/google/callback`;
}

export function googleClient(env: Bindings): Google {
  return new Google(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, googleConnectRedirectUri(env));
}

// ---- encryption ---------------------------------------------------------

const b64 = {
  enc(bytes: Uint8Array): string {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  },
  dec(text: string): Uint8Array {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  },
};

async function encryptionKey(env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">): Promise<CryptoKey> {
  const raw = env.TOKEN_ENCRYPTION_KEY ? b64.dec(env.TOKEN_ENCRYPTION_KEY) : null;
  if (!raw || raw.length !== 32) {
    throw new Error("TOKEN_ENCRYPTION_KEY must be set to 32 random bytes, base64 (openssl rand -base64 32)");
  }
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** "iv.ciphertext", both base64. */
export async function encryptSecret(env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(env), new TextEncoder().encode(plain));
  return `${b64.enc(iv)}.${b64.enc(new Uint8Array(ct))}`;
}

export async function decryptSecret(env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">, sealed: string): Promise<string> {
  const [iv, ct] = sealed.split(".");
  if (!iv || !ct) throw new Error("malformed sealed secret");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64.dec(iv) }, await encryptionKey(env), b64.dec(ct));
  return new TextDecoder().decode(pt);
}

// ---- connection store ---------------------------------------------------

export interface GoogleConnectionInfo {
  email: string;
  scopes: string[];
  connectedAt: string;
}

export async function getGoogleConnection(env: Bindings, orgId: string): Promise<GoogleConnectionInfo | null> {
  const row = await db(env.DB).select().from(schema.googleConnections).where(eq(schema.googleConnections.orgId, orgId)).get();
  return row ? { email: row.email, scopes: row.scopes.split(" ").filter(Boolean), connectedAt: row.updatedAt } : null;
}

export async function saveGoogleConnection(
  env: Bindings,
  input: { orgId: string; email: string; refreshToken: string; accessToken: string; expiresAt: Date; scopes: string[]; userId: string },
): Promise<void> {
  const values = {
    orgId: input.orgId,
    email: input.email,
    refreshTokenEnc: await encryptSecret(env, input.refreshToken),
    accessToken: input.accessToken,
    accessTokenExpiresAt: input.expiresAt.getTime(),
    scopes: input.scopes.join(" "),
    connectedBy: input.userId,
    updatedAt: new Date().toISOString(),
  };
  const { orgId: _o, ...update } = values;
  await db(env.DB).insert(schema.googleConnections).values(values).onConflictDoUpdate({ target: schema.googleConnections.orgId, set: update });
}

export async function deleteGoogleConnection(env: Bindings, orgId: string): Promise<void> {
  const d = db(env.DB);
  const row = await d.select().from(schema.googleConnections).where(eq(schema.googleConnections.orgId, orgId)).get();
  if (!row) return;
  try {
    await googleClient(env).revokeToken(await decryptSecret(env, row.refreshTokenEnc));
  } catch (err) {
    console.warn("google token revoke failed; deleting locally anyway", err);
  }
  await d.delete(schema.googleConnections).where(eq(schema.googleConnections.orgId, orgId));
}

/** Returns a valid access token for the org's connected Admin Google account, refreshing if needed. */
export async function getGoogleAccessToken(env: Bindings, orgId: string): Promise<string> {
  const d = db(env.DB);
  const t = schema.googleConnections;
  const row = await d.select().from(t).where(eq(t.orgId, orgId)).get();
  if (!row) throw new GoogleNotConnectedError();
  if (row.accessToken && row.accessTokenExpiresAt && row.accessTokenExpiresAt - 60_000 > Date.now()) return row.accessToken;

  let tokens;
  try {
    tokens = await googleClient(env).refreshAccessToken(await decryptSecret(env, row.refreshTokenEnc));
  } catch (err) {
    // invalid_grant: the Admin revoked access or the Workspace admin blocked the app. Ask to reconnect.
    console.error("google token refresh failed", err);
    throw new GoogleNotConnectedError("Google access expired or was revoked. Reconnect Google in Settings > Email.");
  }
  const accessToken = tokens.accessToken();
  await d
    .update(t)
    .set({ accessToken, accessTokenExpiresAt: tokens.accessTokenExpiresAt().getTime() })
    .where(eq(t.orgId, orgId));
  return accessToken;
}

/** fetch() against a Google API as the Admin. Throws GoogleApiError on non-2xx. */
export async function googleFetch(env: Bindings, orgId: string, url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getGoogleAccessToken(env, orgId);
  const res = await fetch(url, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers },
  });
  if (!res.ok) throw new GoogleApiError(res.status, await res.text().catch(() => ""));
  return res;
}

export class GoogleApiError extends Error {
  constructor(public status: number, public body: string) {
    super(`Google API ${status}: ${body.slice(0, 300)}`);
    this.name = "GoogleApiError";
  }
}
