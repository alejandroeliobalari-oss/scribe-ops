import { describe, expect, it } from "vitest";
import { buildMimeMessage, encodeHeader, formatAddress, toGmailRaw } from "./mime";

const decodeB64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\r\n/g, "")), (c) => c.charCodeAt(0)));

describe("mime", () => {
  it("encodes non-ASCII subjects and keeps ASCII as is", () => {
    expect(encodeHeader("Shift update")).toBe("Shift update");
    expect(encodeHeader("Turno – mañana")).toMatch(/^=\?UTF-8\?B\?.+\?=$/);
  });
  it("strips line breaks from headers (no header injection)", () => {
    expect(encodeHeader("Hi\r\nBcc: evil@example.com")).toBe("Hi Bcc: evil@example.com");
    expect(() => formatAddress("a@example.com\r\nBcc: x@y.z")).toThrow();
  });
  it("formats a named address", () => {
    expect(formatAddress("lin@example.com", 'Dr. "Avery" Lin')).toBe('"Dr. Avery Lin" <lin@example.com>');
  });
  it("builds a message whose body decodes back to the text", () => {
    const msg = buildMimeMessage({ to: "a@example.com", toName: "A", subject: "Hello", body: "Line 1\nLíne 2" });
    const [head, body] = msg.split("\r\n\r\n");
    expect(head).toContain("To: \"A\" <a@example.com>");
    expect(head).toContain("Content-Transfer-Encoding: base64");
    expect(decodeB64(body!)).toBe("Line 1\r\nLíne 2");
    expect(toGmailRaw(msg)).not.toMatch(/[+/=]/);
  });
});
