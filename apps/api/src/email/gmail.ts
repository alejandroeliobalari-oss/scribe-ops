/** Sending email as the Admin through the Gmail API (docs/adr/0005). */
import type { Bindings } from "../env";
import { companyIdentity } from "../company/identity";
import { getGoogleConnection, googleFetch } from "../google/token";
import { renderEmailHtml } from "./layout";
import { buildMimeMessage, toGmailRaw, type MimeInput } from "./mime";
import { countUsage } from "../ops/usage";

/**
 * Sends an email from the org's connected Google account: the plain text, plus the same email in
 * the company's name and logo (email/layout.ts, PUB10, docs/adr/0073). With `fromCompany`, it
 * comes from the company's notice sender name when one is set (Settings > Company).
 * Throws GoogleNotConnectedError when Google is not connected, GoogleApiError on a Gmail error.
 * Most callers want deliver() in ./outbox, which logs the send and falls back to a Gmail draft link.
 */
export async function sendEmail(env: Bindings, orgId: string, msg: MimeInput, opts: { fromCompany?: boolean } = {}): Promise<{ id: string }> {
  const company = await companyIdentity(env, orgId);
  const account = opts.fromCompany && company.senderName ? await getGoogleConnection(env, orgId) : null;
  const from = account ? { email: account.email, name: company.senderName! } : null;
  const html = msg.html ?? renderEmailHtml({ subject: msg.subject, body: msg.body, appUrl: company.appUrl, company });
  const res = await googleFetch(env, orgId, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    body: JSON.stringify({ raw: toGmailRaw(buildMimeMessage({ ...msg, from, html })) }),
  });
  const json = (await res.json()) as { id: string };
  // Free-plan limits watch (OPS2): Gmail caps sends per day.
  await countUsage(env, orgId, "gmail_sends");
  return { id: json.id };
}
