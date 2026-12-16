/**
 * Owned by workstream: AI assistant. Text hygiene before and after the AI sees an email.
 * Provider emails can mention patients (docs/adr/0004, 0006): we cut quoted history and
 * signatures, mask obvious patient identifiers, and cap length. The model is also told to
 * leave patient details out; this is the belt to that pair of braces.
 */

const MAX_BODY_CHARS = 6000;

/** Keep only the newest message: drop quoted replies, forwarded history and signatures. */
export function newestPart(body: string): string {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (/^On .{4,200}wrote:$/i.test(t)) break;
    if (/^-{2,}\s*(Original|Forwarded) Message\s*-{2,}$/i.test(t)) break;
    if (/^From: .+/i.test(t) && out.length > 0) break;
    if (t === "--" || t === "-- ") break;
    if (/^Sent from my (iPhone|iPad|Android|phone)/i.test(t)) break;
    if (t.startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const PATTERNS: [RegExp, string][] = [
  // Medical record / account numbers: "MRN 1234567", "MRN: A12345", "acct #123456"
  [/\b(MRN|MR#|medical record( number| no\.?)?|acct|account( number| no\.?)?|FIN|CSN|encounter( number| no\.?)?)\s*[:#]?\s*[A-Z0-9-]{4,}\b/gi, "[id removed]"],
  // Dates of birth: "DOB 01/02/1960", "born 1960-01-02", "D.O.B.: 1/2/60"
  [/\b(DOB|D\.O\.B\.?|date of birth|born)\s*[:]?\s*\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/gi, "[date of birth removed]"],
  // Social security numbers
  [/\b\d{3}-\d{2}-\d{4}\b/g, "[ssn removed]"],
  // Patient names after a cue word: "patient John Smith", "pt: Jane Doe"
  [/\b([Pp]atient|[Pp]t\.?)\s*:?\s+(?:name\s*:?\s*)?[A-Z][a-z'-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'-]+)?/g, "$1 [name removed]"],
  // Room/bed numbers often accompany patient mentions
  [/\b(room|rm\.?|bed)\s*#?\s*\d{1,4}[A-Z]?\b/gi, "$1 [removed]"],
];

/** Mask obvious patient identifiers. Not perfect by design; the Admin still reviews every Suggestion. */
export function maskPatientIdentifiers(text: string): string {
  return PATTERNS.reduce((t, [re, rep]) => t.replace(re, rep), text);
}

/** What the AI is allowed to read from an email body. */
export function prepareBody(body: string): string {
  return maskPatientIdentifiers(newestPart(body)).slice(0, MAX_BODY_CHARS);
}

/** Clean an AI-written string before it is stored: mask, collapse whitespace, cap length. */
export function cleanOutput(text: string | undefined | null, max: number): string | undefined {
  if (!text) return undefined;
  const t = maskPatientIdentifiers(text).replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Plain text from an HTML email part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
