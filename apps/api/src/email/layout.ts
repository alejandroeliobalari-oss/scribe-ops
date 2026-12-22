/**
 * PUB10: automatic and manual emails look like Roster. Every email still goes out as plain text
 * (the template wording and every merge field are unchanged); this builds the HTML version that
 * sits beside it: the company's logo or name (docs/adr/0073), links as Roster's teal button, and shift lines laid out
 * like a shift in the app (day and time first, then the place and the people).
 *
 * Email clients ignore most CSS, so this is table layout with inline styles only, and system
 * fonts. The logo is the one image; its alt text is the company's name, so the name shows even with
 * images blocked.
 */

/** Roster's colors (apps/web/src/index.css, light theme), as hex for email clients. */
const C = {
  brand: "#007373",
  brandText: "#ffffff",
  text: "#1f2328",
  muted: "#5c6470",
  border: "#e3e6ea",
  page: "#f6f7f8",
  card: "#ffffff",
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const TITLE_FONT = "'Space Grotesk','Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g;
const ONLY_URL = /^\s*(?:[^\s:]+:\s*)?(https?:\/\/\S+?)[.,;]?\s*$/;

/**
 * A shift line, as Roster's emails write them: "Mon, Jan 4 · 8:00 AM – 5:00 PM · North Clinic · Taylor Kim".
 * Day first, a time range, then at least one more part.
 */
const SHIFT_LINE = /^(?:[A-Z][a-z]{2},? [A-Z][a-z]{2} \d{1,2}|[A-Z][a-z]+day, [A-Z][a-z]{2} \d{1,2})[^·]*·\s*\d{1,2}:\d{2}\s?[AP]M\s*[–-]\s*\d{1,2}:\d{2}\s?[AP]M(\s*·[^·]+)+$/;

const link = (url: string) => `<a href="${escapeHtml(url)}" style="color:${C.brand};text-decoration:underline">${escapeHtml(url)}</a>`;

function inline(text: string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    out += escapeHtml(text.slice(last, m.index));
    out += link(m[0]);
    last = m.index! + m[0].length;
  }
  return out + escapeHtml(text.slice(last));
}

function button(url: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 16px"><tr><td style="border-radius:8px;background:${C.brand}">
<a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;font:600 15px/20px ${FONT};color:${C.brandText};text-decoration:none;border-radius:8px">${escapeHtml(label)}</a>
</td></tr></table>`;
}

function shiftRows(lines: string[]): string {
  const rows = lines
    .map((line, i) => {
      const [day, time, ...rest] = line.split(/\s*·\s*/);
      const who = rest.join(" · ");
      const open = /not yet assigned|^open$/i.test(rest.at(-1) ?? "");
      return `<tr><td style="padding:10px 14px;${i ? `border-top:1px solid ${C.border};` : ""}font:14px/20px ${FONT};color:${C.text}">
<div style="font-weight:600">${escapeHtml(`${day} · ${time}`)}</div>
<div style="color:${open ? "#9a5b00" : C.muted}">${escapeHtml(who)}</div>
</td></tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 16px;border:1px solid ${C.border};border-radius:8px;border-collapse:separate">${rows}</table>`;
}

/** Plain body text to email HTML blocks: paragraphs, buttons for lone links, shift tables. */
export function bodyToHtml(body: string, appUrl?: string): string {
  const blocks = body.replace(/\r\n/g, "\n").trim().split(/\n{2,}/);
  const out: string[] = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    let para: string[] = [];
    let shifts: string[] = [];
    const flushPara = () => {
      if (para.length) out.push(`<p style="margin:0 0 16px;font:15px/22px ${FONT};color:${C.text}">${para.map(inline).join("<br>")}</p>`);
      para = [];
    };
    const flushShifts = () => {
      if (shifts.length) out.push(shiftRows(shifts));
      shifts = [];
    };
    for (const line of lines) {
      if (SHIFT_LINE.test(line.trim())) {
        flushPara();
        shifts.push(line.trim());
        continue;
      }
      flushShifts();
      const only = line.match(ONLY_URL);
      if (only && !/\s/.test(only[1]!)) {
        flushPara();
        const url = only[1]!;
        const inApp = !!appUrl && url.startsWith(appUrl);
        out.push(button(url, /\/book\//.test(url) ? "Pick a time" : inApp ? "Open in Roster" : "Open link"));
        continue;
      }
      para.push(line);
    }
    flushPara();
    flushShifts();
  }
  return out.join("\n");
}

export interface EmailLayoutInput {
  subject: string;
  body: string;
  /** The web app's address, to label links into Roster. */
  appUrl?: string;
  /** Whose email this is. */
  company: { name: string; logoUrl: string | null };
}

/** The whole HTML email: the company's logo or name, the body as blocks, and a quiet footer. */
export function renderEmailHtml({ subject, body, appUrl, company }: EmailLayoutInput): string {
  const home = appUrl ? `<a href="${escapeHtml(appUrl)}" style="color:${C.brand};text-decoration:none">` : "";
  // The style on the image dresses its alt text when images are blocked.
  const mark = company.logoUrl
    ? `<img src="${escapeHtml(company.logoUrl)}" alt="${escapeHtml(company.name)}" height="40" style="display:block;height:40px;max-width:240px;width:auto;border:0;font:600 24px/28px ${TITLE_FONT};color:${C.brand}">`
    : escapeHtml(company.name);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.page}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 4px 12px;font:600 24px/28px ${TITLE_FONT};letter-spacing:-0.02em;color:${C.brand}">${home}${mark}${home ? "</a>" : ""}</td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.border};border-radius:12px;padding:24px">
${bodyToHtml(body, appUrl)}
</td></tr>
<tr><td style="padding:12px 4px 0;font:12px/18px ${FONT};color:${C.muted}">Sent by ${escapeHtml(company.name)}. Reply to this email to reach the person who sent it.</td></tr>
</table>
</td></tr></table>
</body></html>`;
}
