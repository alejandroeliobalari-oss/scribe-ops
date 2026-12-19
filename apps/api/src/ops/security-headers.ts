/**
 * Security headers on every response the Worker itself sends (audit 2026-12-19, docs/adr/0054).
 * Pages and files from the web app get theirs from apps/web/public/_headers.
 * API answers are JSON or files, never pages to run, so their policy allows nothing to load.
 */
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../env";

export const API_SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
};

export function securityHeaders(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    // A WebSocket upgrade's headers can't be changed.
    if (c.res.status === 101) return;
    // Files (documents, photos, exports) keep the browser's own viewer working: no CSP on them.
    const json = (c.res.headers.get("content-type") ?? "").includes("json");
    const want = Object.entries(API_SECURITY_HEADERS).filter(([k]) => json || k !== "Content-Security-Policy");
    try {
      for (const [k, v] of want) if (!c.res.headers.has(k)) c.res.headers.set(k, v);
    } catch {
      // Headers of a response passed through from fetch() are read-only: copy it first.
      const res = new Response(c.res.body, c.res);
      for (const [k, v] of want) if (!res.headers.has(k)) res.headers.set(k, v);
      c.res = res;
    }
  };
}

/**
 * The live channel only accepts sockets opened by Roster's own pages. Browsers always send
 * Origin on a WebSocket handshake; a missing one (a script outside a browser) still needs a session.
 */
export function sameOriginSocket(origin: string | undefined, host: string | undefined, allowed: string[]): boolean {
  if (!origin) return true;
  if (allowed.includes(origin)) return true;
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}
