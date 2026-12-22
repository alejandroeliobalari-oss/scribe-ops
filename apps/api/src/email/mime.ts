/** Builds RFC 5322 messages (plain text, plus an HTML version when given) for the Gmail API's users.messages.send (raw). */

function utf8Base64(text: string): string {
  let s = "";
  for (const b of new TextEncoder().encode(text)) s += String.fromCharCode(b);
  return btoa(s);
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** RFC 2047 encoded-word when the header has non-ASCII characters. */
export function encodeHeader(value: string): string {
  const v = oneLine(value);
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${utf8Base64(v)}?=`;
}

export function formatAddress(email: string, name?: string | null): string {
  const addr = oneLine(email);
  if (!/^[^\s@<>",]+@[^\s@<>",]+$/.test(addr)) throw new Error(`invalid email address: ${addr}`);
  if (!name) return addr;
  const n = oneLine(name);
  // eslint-disable-next-line no-control-regex
  const display = /^[\x20-\x7e]*$/.test(n) ? `"${n.replace(/["\\]/g, "")}"` : encodeHeader(n);
  return `${display} <${addr}>`;
}

export interface MimeInput {
  to: string;
  toName?: string | null;
  /** Who it comes from. Without it Gmail uses the account's own name. The address must be the connected account's. */
  from?: { email: string; name: string } | null;
  subject: string;
  body: string;
  /** The same email as HTML (email/layout.ts). Sent as multipart/alternative beside the text. */
  html?: string;
}

const b64Lines = (text: string) => utf8Base64(text.replace(/\r?\n/g, "\r\n")).replace(/.{1,76}/g, "$&\r\n");

export function buildMimeMessage(input: MimeInput): string {
  const head = [...(input.from ? [`From: ${formatAddress(input.from.email, input.from.name)}`] : []), `To: ${formatAddress(input.to, input.toName)}`, `Subject: ${encodeHeader(input.subject)}`, "MIME-Version: 1.0"];
  if (!input.html) {
    return [...head, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", b64Lines(input.body)].join("\r\n");
  }
  const boundary = `roster_${crypto.randomUUID().replace(/-/g, "")}`;
  return [
    ...head,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(input.body),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(input.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/** base64url of the whole message, as Gmail's `raw` field wants. */
export function toGmailRaw(message: string): string {
  return utf8Base64(message).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
