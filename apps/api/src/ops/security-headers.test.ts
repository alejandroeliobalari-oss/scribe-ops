import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { sameOriginSocket, securityHeaders } from "./security-headers";

describe("securityHeaders", () => {
  const app = new Hono()
    .use("*", securityHeaders() as never)
    .get("/json", (c) => c.json({ ok: true }))
    .get("/file", () => new Response("%PDF", { headers: { "content-type": "application/pdf" } }));

  it("adds the standard headers and a locked-down CSP to JSON answers", async () => {
    const res = await app.request("/json");
    expect(res.headers.get("strict-transport-security")).toContain("max-age=31536000");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("leaves CSP off files so the browser's viewer still works", async () => {
    const res = await app.request("/file");
    expect(res.headers.get("content-security-policy")).toBeNull();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("sameOriginSocket", () => {
  const allowed = ["https://roster.example.dev"];
  it("accepts Roster's own pages and the same host", () => {
    expect(sameOriginSocket("https://roster.example.dev", "roster.example.dev", allowed)).toBe(true);
    expect(sameOriginSocket("http://localhost:5174", "localhost:5174", allowed)).toBe(true);
    expect(sameOriginSocket(undefined, "roster.example.dev", allowed)).toBe(true);
  });
  it("refuses other sites", () => {
    expect(sameOriginSocket("https://evil.example", "roster.example.dev", allowed)).toBe(false);
    expect(sameOriginSocket("null", "roster.example.dev", allowed)).toBe(false);
  });
});
