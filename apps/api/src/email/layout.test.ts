import { describe, expect, it } from "vitest";
import { DEFAULT_SYSTEM_TEMPLATES, SAMPLE_VALUES, renderTemplate } from "@scribe-ops/shared";
import { bodyToHtml, renderEmailHtml } from "./layout";
import { buildMimeMessage } from "./mime";

const decodeB64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\r\n/g, "")), (c) => c.charCodeAt(0)));

describe("email layout (PUB10)", () => {
  it("renders a test email with the company's name and every word of the body", () => {
    for (const t of Object.values(DEFAULT_SYSTEM_TEMPLATES)) {
      const body = renderTemplate(t.body, SAMPLE_VALUES).text;
      const html = renderEmailHtml({ subject: renderTemplate(t.subject, SAMPLE_VALUES).text, body, appUrl: "https://roster.example.com", company: { name: "Acme Care", logoUrl: null } });
      expect(html).toContain(">Acme Care<");
      // Merge fields stay filled in: each sample value that the template uses appears in the HTML.
      for (const v of Object.values(SAMPLE_VALUES)) if (body.includes(v!.split("\n")[0]!)) expect(html).toContain(v!.split("\n")[0]!.split(" · ")[0]!);
    }
  });
  it("escapes text so a name can't inject HTML", () => {
    expect(bodyToHtml("Hi <b>Taylor</b> & co")).toContain("Hi &lt;b&gt;Taylor&lt;/b&gt; &amp; co");
  });
  it("turns a link on its own line into a button and inline links into links", () => {
    const html = bodyToHtml("Pick a time:\nhttps://app.example.com/book/abc123\n\nOr see https://example.com/help.", "https://app.example.com");
    expect(html).toContain(">Pick a time</a>");
    expect(html).toContain('href="https://example.com/help"');
  });
  it("lays shift lines out like the app", () => {
    const html = bodyToHtml(SAMPLE_VALUES["week.schedule"]!);
    expect(html).toContain("<table");
    expect(html).toContain("Mon, Jan 4 · 8:00 AM – 5:00 PM");
    expect(html).toContain("North Clinic · not yet assigned");
  });
  it("sends text and HTML together", () => {
    const msg = buildMimeMessage({ to: "a@example.com", subject: "Hi", body: "Line 1", html: "<p>Line 1</p>" });
    expect(msg).toMatch(/Content-Type: multipart\/alternative; boundary="roster_\w+"/);
    const parts = msg.split(/--roster_\w+/);
    expect(decodeB64(parts[1]!.split("\r\n\r\n")[1]!)).toBe("Line 1");
    expect(decodeB64(parts[2]!.split("\r\n\r\n")[1]!)).toBe("<p>Line 1</p>");
  });
});
