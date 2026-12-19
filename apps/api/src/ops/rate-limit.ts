/**
 * Rate limits for public pages (SEC5, docs/adr/0016): a fixed-window counter per client IP and
 * bucket in D1, so the public Booking Link page and sign-in can't be hammered. No new
 * Cloudflare binding needed; expired counters are deleted nightly (ops/retention.ts).
 */
import type { MiddlewareHandler } from "hono";
import { sql } from "drizzle-orm";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";

export interface Limit {
  /** Name of the counter, e.g. "booking-read". */
  bucket: string;
  max: number;
  windowSeconds: number;
}

export function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
}

/** Counts one hit; true when still under the limit. */
export async function hit(d1: D1Database, limit: Limit, who: string, now = Date.now()): Promise<{ ok: boolean; retryAfter: number }> {
  const windowMs = limit.windowSeconds * 1000;
  const start = Math.floor(now / windowMs) * windowMs;
  const key = `${limit.bucket}:${who}:${start}`;
  const row = await db(d1)
    .insert(schema.rateLimits)
    .values({ key, count: 1, expiresAt: start + windowMs })
    .onConflictDoUpdate({ target: schema.rateLimits.key, set: { count: sql`${schema.rateLimits.count} + 1` } })
    .returning({ count: schema.rateLimits.count })
    .get();
  return { ok: row.count <= limit.max, retryAfter: Math.ceil((start + windowMs - now) / 1000) };
}

/** Answers 429 with Retry-After once a client goes over `limit`. Fails open if the counter can't be written. */
export function rateLimit(limit: Limit): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    let res: { ok: boolean; retryAfter: number } = { ok: true, retryAfter: 0 };
    try {
      res = await hit(c.env.DB, limit, clientIp(c.req.raw));
    } catch (err) {
      console.warn("rate limit check failed", err);
    }
    if (!res.ok) {
      c.header("Retry-After", String(res.retryAfter));
      return c.json({ error: "rate_limited", retryAfter: res.retryAfter }, 429);
    }
    await next();
  };
}

/** Public Booking Link page: reading slots and booking. */
export const BOOKING_READ: Limit = { bucket: "booking-read", max: 60, windowSeconds: 600 };
export const BOOKING_WRITE: Limit = { bucket: "booking-write", max: 10, windowSeconds: 600 };
/** Starting Google sign-in and the local dev login. */
export const SIGN_IN: Limit = { bucket: "sign-in", max: 30, windowSeconds: 600 };
/** Asking for an email sign-in link (docs/adr/0051): few per address window, so it can't be used to flood an inbox. */
export const EMAIL_LINK: Limit = { bucket: "email-link", max: 5, windowSeconds: 600 };
