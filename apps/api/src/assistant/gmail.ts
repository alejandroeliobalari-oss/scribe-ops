/**
 * Owned by workstream: AI assistant. Minimal Gmail REST client, authorised with the
 * Admin's token from google/token.ts (owned by the email workstream). Nothing read here
 * is stored: callers keep only message ids, summaries and proposed changes (docs/adr/0006).
 */
import { isAutomaticEmail } from "@scribe-ops/shared";
import { htmlToText } from "./scrub";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

export class GmailError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function gmail<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers },
  });
  if (!res.ok) throw new GmailError(res.status, `Gmail ${res.status} on ${path.split("?")[0]}`);
  return (await res.json()) as T;
}

/** Ids of inbox messages received after `afterUnix` (seconds), newest first, excluding ones the Admin sent. */
export async function listMessageIds(token: string, afterUnix: number, max = 50): Promise<string[]> {
  const q = encodeURIComponent(`in:inbox -from:me after:${afterUnix}`);
  const res = await gmail<{ messages?: { id: string }[] }>(token, `/messages?q=${q}&maxResults=${max}`);
  return (res.messages ?? []).map((m) => m.id);
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
}
interface GmailMessage {
  id: string;
  threadId?: string;
  internalDate?: string;
  payload?: GmailPart;
}

export interface MessageHeaders {
  id: string;
  fromEmail: string | null;
  fromName: string | null;
  subject: string;
  receivedAt: string;
  /** Gmail conversation id (Task rules: one task per conversation). */
  threadId?: string;
  /** Machine-sent mail: Auto-Submitted, Precedence, List-Id or X-Autoreply headers (RFC 3834). */
  automatic?: boolean;
}

function header(part: GmailPart | undefined, name: string): string | undefined {
  return part?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;
}

/** Parses `"Dr. Lin" <lin@example.com>` into its parts. */
export function parseFrom(value: string | undefined): { email: string | null; name: string | null } {
  if (!value) return { email: null, name: null };
  const m = value.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1]!.trim() || null, email: m[2]!.trim().toLowerCase() };
  return { name: null, email: value.trim().toLowerCase() };
}

/** The mailbox's current history id: where incremental sync (history.list) starts from. */
export async function getHistoryId(token: string): Promise<string> {
  return (await gmail<{ historyId: string }>(token, "/profile")).historyId;
}

/**
 * Ids of messages added to the inbox since `startHistoryId`, oldest first, and the newest history
 * id to store. Throws GmailError 404 when the id is too old (Gmail keeps about a week, sometimes
 * less): the caller then falls back to listing by date. Google's recommended sync for Gmail.
 */
export async function listAddedSince(token: string, startHistoryId: string, maxPages = 3): Promise<{ ids: string[]; historyId: string; calls: number }> {
  type Page = { history?: { messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[]; historyId: string; nextPageToken?: string };
  const ids: string[] = [];
  let pageToken: string | undefined;
  let historyId = startHistoryId;
  let calls = 0;
  do {
    const res = await gmail<Page>(
      token,
      `/history?startHistoryId=${encodeURIComponent(startHistoryId)}&historyTypes=messageAdded&labelId=INBOX&maxResults=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
    );
    calls++;
    historyId = res.historyId;
    for (const h of res.history ?? [])
      for (const a of h.messagesAdded ?? []) if (!a.message.labelIds?.includes("SENT") && !ids.includes(a.message.id)) ids.push(a.message.id);
    pageToken = res.nextPageToken;
  } while (pageToken && calls < maxPages);
  return { ids, historyId, calls };
}

/** Headers only: lets us drop mail from unknown senders without fetching its body. */
export async function getHeaders(token: string, id: string): Promise<MessageHeaders> {
  const msg = await gmail<GmailMessage>(
    token,
    `/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Auto-Submitted&metadataHeaders=Precedence&metadataHeaders=List-Id&metadataHeaders=X-Autoreply`,
  );
  const from = parseFrom(header(msg.payload, "From"));
  return {
    id,
    fromEmail: from.email,
    fromName: from.name,
    subject: header(msg.payload, "Subject") ?? "",
    receivedAt: new Date(Number(msg.internalDate ?? Date.now())).toISOString(),
    threadId: msg.threadId,
    automatic: isAutomaticEmail({
      autoSubmitted: header(msg.payload, "Auto-Submitted"),
      precedence: header(msg.payload, "Precedence"),
      listId: header(msg.payload, "List-Id"),
      autoReply: header(msg.payload, "X-Autoreply"),
    }),
  };
}

function decodeBase64Url(data: string): string {
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Picks text/plain, else text/html converted to text. Attachments are ignored. */
export function extractText(part: GmailPart | undefined): string {
  if (!part) return "";
  const plain: string[] = [];
  const html: string[] = [];
  const walk = (p: GmailPart) => {
    if (p.filename) return;
    if (p.mimeType === "text/plain" && p.body?.data) plain.push(decodeBase64Url(p.body.data));
    else if (p.mimeType === "text/html" && p.body?.data) html.push(decodeBase64Url(p.body.data));
    p.parts?.forEach(walk);
  };
  walk(part);
  if (plain.length) return plain.join("\n");
  return htmlToText(html.join("\n"));
}

/** Body text, held in memory only for the length of one AI call. */
export async function getBodyText(token: string, id: string): Promise<string> {
  const msg = await gmail<GmailMessage>(token, `/messages/${id}?format=full`);
  return extractText(msg.payload);
}

function encodeHeader(value: string): string {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(value)))}?=`;
}

function base64UrlUtf8(s: string): string {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Builds the RFC 822 message Gmail's send endpoint expects. */
export function buildRawEmail(to: string, subject: string, body: string): string {
  const mime = [
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
    body,
  ].join("\r\n");
  return base64UrlUtf8(mime);
}

export async function sendPlainEmail(token: string, to: string, subject: string, body: string): Promise<string> {
  const res = await gmail<{ id: string }>(token, "/messages/send", {
    method: "POST",
    body: JSON.stringify({ raw: buildRawEmail(to, subject, body) }),
  });
  return res.id;
}

/** Fallback when Gmail isn't connected: a prefilled compose window the Admin sends by hand. */
export function composeUrl(to: string, subject: string, body: string): string {
  const p = new URLSearchParams({ view: "cm", fs: "1", to, su: subject, body });
  return `https://mail.google.com/mail/?${p.toString()}`;
}

/** Link the Review Queue uses to open the source email in Gmail. */
export function gmailLink(messageId: string): string {
  return `https://mail.google.com/mail/u/0/#all/${messageId}`;
}
