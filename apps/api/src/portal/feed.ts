/**
 * Private calendar feed (POR1): a Scribe's Shifts as an iCalendar (.ics) feed that Google and
 * Apple Calendar subscribe to and refresh on their own. Public by design, so the URL itself
 * is the secret: a random token per Scribe, revoked by resetting it in the portal. Shows
 * Provider, Site and times only; never patient information (docs/adr/0004).
 *
 *   GET /api/feeds/scribe/:token.ics
 */
import { inActiveCompany } from "../company/active";
import { Hono } from "hono";
import { and, eq, gte, lte } from "drizzle-orm";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";
import { published } from "../shifts/published";

const { scribes, shifts, sites, providers } = schema;
const DAY_MS = 86_400_000;
/** How far back and ahead the feed reaches. */
export const FEED_PAST_DAYS = 30;
export const FEED_FUTURE_DAYS = 180;

export interface FeedShift {
  id: string;
  startsAt: string;
  endsAt: string;
  status: "assigned" | "open" | "cancelled";
  providerName: string;
  siteName: string;
  address: string | null;
  entrance: string | null;
  parking: string | null;
  precharted: boolean;
  updatedAt?: string;
}

/** 2026-12-17T14:00:00.000Z → 20261217T140000Z */
const icsTime = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** Escapes text per RFC 5545 (backslash, semicolon, comma, newline). */
export const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** Folds lines longer than 75 octets (approximated by characters). */
const fold = (line: string) => {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  out.push(rest);
  return out.join("\r\n");
};

export function buildIcs(name: string, list: FeedShift[], now = new Date()): string {
  const stamp = icsTime(now.toISOString());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Roster//Scribe shifts//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsText(`Roster: ${name}`)}`,
    "X-PUBLISHED-TTL:PT1H",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
  ];
  for (const s of list) {
    const details = [s.precharted ? "Precharted" : null, s.entrance ? `Entrance: ${s.entrance}` : null, s.parking ? `Parking: ${s.parking}` : null].filter(Boolean).join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${s.id}@roster`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsTime(s.startsAt)}`,
      `DTEND:${icsTime(s.endsAt)}`,
      `SUMMARY:${icsText(`Scribe: ${s.providerName}`)}`,
      `LOCATION:${icsText([s.siteName, s.address].filter(Boolean).join(", "))}`,
      ...(details ? [`DESCRIPTION:${icsText(details)}`] : []),
      `STATUS:${s.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export const feedRoutes = new Hono<AppEnv>().get("/scribe/:file", async (c) => {
  const token = c.req.param("file").replace(/\.ics$/, "");
  if (token.length < 20) return c.text("Not found", 404);
  const d = db(c.env.DB);
  const scribe = await d.select({ id: scribes.id, orgId: scribes.orgId, name: scribes.name }).from(scribes).where(and(eq(scribes.calendarFeedToken, token), inActiveCompany(scribes.orgId))).get();
  if (!scribe) return c.text("Not found", 404);
  const from = new Date(Date.now() - FEED_PAST_DAYS * DAY_MS).toISOString();
  const to = new Date(Date.now() + FEED_FUTURE_DAYS * DAY_MS).toISOString();
  const rows = await d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      status: shifts.status,
      providerName: providers.name,
      siteName: sites.name,
      address: sites.address,
      entrance: sites.entrance,
      parking: sites.parking,
      precharted: shifts.precharted,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.orgId, scribe.orgId), eq(shifts.scribeId, scribe.id), published(), gte(shifts.endsAt, from), lte(shifts.startsAt, to)))
    .orderBy(shifts.startsAt)
    .limit(1000);
  return new Response(buildIcs(scribe.name, rows), {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": 'inline; filename="roster.ics"',
      "cache-control": "private, max-age=300",
      "x-robots-tag": "noindex",
    },
  });
});
