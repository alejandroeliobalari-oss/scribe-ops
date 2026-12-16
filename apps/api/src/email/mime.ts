/** Builds RFC 5322 plain-text messages for the Gmail API's users.messages.send (raw). */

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
  subject: string;
  body: string;
}

export function buildMimeMessage(input: MimeInput): string {
  const body = utf8Base64(input.body.replace(/\r?\n/g, "\r\n")).replace(/.{1,76}/g, "$&\r\n");
  return [
    `To: ${formatAddress(input.to, input.toName)}`,
    `Subject: ${encodeHeader(input.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
}

/** base64url of the whole message, as Gmail's `raw` field wants. */
export function toGmailRaw(message: string): string {
  return utf8Base64(message).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
