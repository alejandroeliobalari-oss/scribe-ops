/**
 * Text messages (COM3). Paid per message, so they stay off until Ale turns them on
 * (Settings > Notifications and messaging) and sets the provider's secrets. Only urgent
 * notifications (call-outs, same-day open shifts) are texted, and only to people who opted
 * in (Ale, 2026-12-17). Every text ends with the STOP line carriers expect.
 */
import type { SmsProvider } from "@scribe-ops/shared";
import type { Bindings } from "../env";

export type SmsOutcome = { ok: true; id: string | null } | { ok: false; error: string };

/** US numbers typed as "(555) 123-4567" or "555.123.4567" become +15551234567. */
export function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  const d = digits.replace(/\D/g, "");
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return null;
}

/** `from` is the company's number (company/numbers.ts smsFromNumber): its own or the shared one. */
export function smsConfigured(env: Bindings, provider: SmsProvider | null, from: string | null): boolean {
  if (!provider || !from) return false;
  return provider === "telnyx" ? !!env.TELNYX_API_KEY : !!env.TWILIO_ACCOUNT_SID && !!env.TWILIO_AUTH_TOKEN;
}

/** One text, at most 2 segments long. It starts with the company's name: a shared number texts for several. */
export function smsText(company: string, title: string, body: string | null, link: string | null, appUrl: string, ask?: string): string {
  const url = link ? `${appUrl.replace(/\/$/, "")}${link}` : appUrl;
  const main = [company.slice(0, 40), title, body].filter(Boolean).join(": ");
  // ask: e.g. "Reply YES to take it." (COM6), kept whole however long the message is.
  const tail = `${ask ? ` ${ask}` : ""} ${url} Reply STOP to opt out.`;
  return main.slice(0, 300 - tail.length) + tail;
}

export async function sendSms(env: Bindings, provider: SmsProvider, from: string, to: string, text: string, fetcher: typeof fetch = fetch): Promise<SmsOutcome> {
  try {
    if (provider === "telnyx") {
      const res = await fetcher("https://api.telnyx.com/v2/messages", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.TELNYX_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to, text }),
      });
      const json = (await res.json().catch(() => ({}))) as { data?: { id?: string }; errors?: { detail?: string }[] };
      return res.ok ? { ok: true, id: json.data?.id ?? null } : { ok: false, error: json.errors?.[0]?.detail ?? `Telnyx ${res.status}` };
    }
    const sid = env.TWILIO_ACCOUNT_SID!;
    const res = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${sid}:${env.TWILIO_AUTH_TOKEN}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: from, To: to, Body: text }),
    });
    const json = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
    return res.ok ? { ok: true, id: json.sid ?? null } : { ok: false, error: json.message ?? `Twilio ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
