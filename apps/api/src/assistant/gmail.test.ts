import { describe, expect, it } from "vitest";
import { buildRawEmail, extractText, parseFrom } from "./gmail";

const b64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe("gmail helpers", () => {
  it("parses From headers", () => {
    expect(parseFrom('"Dr. Avery Lin" <Lin@Example.com>')).toEqual({ name: "Dr. Avery Lin", email: "lin@example.com" });
    expect(parseFrom("sam@example.com")).toEqual({ name: null, email: "sam@example.com" });
  });
  it("prefers text/plain and skips attachments", () => {
    const part = {
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/html", body: { data: b64url("<p>html</p>") } },
        { mimeType: "text/plain", body: { data: b64url("plain text") } },
        { mimeType: "text/plain", filename: "notes.txt", body: { data: b64url("attachment") } },
      ],
    };
    expect(extractText(part)).toBe("plain text");
    expect(extractText({ mimeType: "text/html", body: { data: b64url("<p>Hi<br>there</p>") } }).trim()).toBe("Hi\nthere");
  });
  it("builds a base64url RFC 822 message with an encoded non-ASCII subject", () => {
    const raw = buildRawEmail("sam@example.com", "Café check", "Hello");
    const decoded = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
    expect(decoded).toContain("To: sam@example.com");
    expect(decoded).toContain("Subject: =?UTF-8?B?");
    expect(decoded.endsWith("\r\n\r\nHello")).toBe(true);
  });
});
