/**
 * Rate limits for public pages (SEC5, docs/adr/0016): a fixed-window counter per client IP and
 * bucket in D1, so the public Booking Link page and sign-in can't be hammered. No new
 * Cloudflare binding needed; expired counters are deleted nightly (ops/retention.ts).
 */
import type { MiddlewareHandler } from "hono";
import { sql } from "drizzle-orm";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";
import { loadUser } from "../auth/session";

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

/**
 * Signed-in limits for costly work (docs/adr/0069): counted per person AND per company, so one
 * person can't use up their company's share and one company can't use up what every company shares
 * (Workers AI's daily allowance, CPU). Not signed in: the route's own check answers 401.
 */
export function rateLimitSignedIn(perUser: Limit, perOrg: Limit): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    let res: { ok: boolean; retryAfter: number } = { ok: true, retryAfter: 0 };
    try {
      const u = await loadUser(c);
      if (u) {
        const [byOrg, byUser] = [await hit(c.env.DB, perOrg, `org:${u.orgId}`), await hit(c.env.DB, perUser, `user:${u.userId}`)];
        res = !byOrg.ok ? byOrg : byUser;
        if (!byOrg.ok) c.header("x-roster-limit", "company");
      }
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

/** AI features (Ask Roster, explain, summaries, the command bar, help answers): per person and per company, an hour. */
export const AI_PER_USER: Limit = { bucket: "ai-user", max: 60, windowSeconds: 3600 };
export const AI_PER_ORG: Limit = { bucket: "ai-org", max: 600, windowSeconds: 3600 };

/** Public Booking Link page: reading slots and booking. */
export const BOOKING_READ: Limit = { bucket: "booking-read", max: 60, windowSeconds: 600 };
export const BOOKING_WRITE: Limit = { bucket: "booking-write", max: 10, windowSeconds: 600 };
/** Starting Google sign-in and the local dev login. */
export const SIGN_IN: Limit = { bucket: "sign-in", max: 30, windowSeconds: 600 };
/** Checking a company address while typing it (docs/adr/0072). */
export const SIGN_UP_CHECK: Limit = { bucket: "sign-up-check", max: 120, windowSeconds: 600 };
/** Companies started from one network, and tries by one Google account. An email can only start one company anyway. */
export const SIGN_UP_PER_IP: Limit = { bucket: "sign-up", max: 5, windowSeconds: 3600 };
export const SIGN_UP_PER_ACCOUNT: Limit = { bucket: "sign-up-account", max: 20, windowSeconds: 3600 };
/** Asking for an email sign-in link (docs/adr/0051): few per address window, so it can't be used to flood an inbox. */
export const EMAIL_LINK: Limit = { bucket: "email-link", max: 5, windowSeconds: 600 };
