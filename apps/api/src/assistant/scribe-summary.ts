/**
 * Scribe history summary (AI7, workstream 8): one paragraph about a Scribe's record for a review
 * or a reference. The facts are counts and dates from Roster (never notes or patient information);
 * the AI only words them. If the AI is unavailable, the same facts come back as a plain paragraph.
 */
import { and, eq, gte, inArray, ne, sql } from "drizzle-orm";
import type { ScribeSummary } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { AI_MODEL, type AiRunner } from "./extract";
import { addDays, dateIn } from "./util";
import { orgZone } from "../org-zone";

const { scribes, shifts, providers, sites, callOuts, timeOffRequests, kudos, shiftRequests, claimLog } = schema;

export type ScribeFacts = {
  name: string;
  startDate: string | null;
  lastDayAvailable: string | null;
  active: boolean;
  inTraining: boolean;
  onProbation: boolean;
  languages: string[];
  /** Last 12 months unless they started later. */
  since: string;
  shifts: number;
  hours: number;
  callOuts: number;
  pickups: number;
  timeOffRequests: number;
  kudos: number;
  topProviders: string[];
  topSites: string[];
};

export async function loadScribeFacts(env: Bindings, orgId: string, scribeId: string, now = new Date()): Promise<ScribeFacts | null> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const s = await d.select().from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId))).get();
  if (!s) return null;
  const today = dateIn(now, zone);
  const since = s.startDate && s.startDate > addDays(today, -365) ? s.startDate : addDays(today, -365);
  const sinceIso = `${since}T00:00:00.000Z`;
  const [worked, outs, req, claims, off, thanks] = await Promise.all([
    d
      .select({ startsAt: shifts.startsAt, endsAt: shifts.endsAt, provider: providers.name, site: sites.name })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), gte(shifts.startsAt, sinceIso), sql`${shifts.startsAt} < ${now.toISOString()}`)),
    d.select({ n: sql<number>`count(*)` }).from(callOuts).where(and(eq(callOuts.orgId, orgId), eq(callOuts.scribeId, scribeId), gte(callOuts.date, since), ne(callOuts.status, "withdrawn"))).get(),
    d.select({ n: sql<number>`count(*)` }).from(shiftRequests).where(and(eq(shiftRequests.orgId, orgId), eq(shiftRequests.scribeId, scribeId), eq(shiftRequests.status, "approved"), gte(shiftRequests.createdAt, sinceIso))).get(),
    d.select({ n: sql<number>`count(*)` }).from(claimLog).where(and(eq(claimLog.orgId, orgId), eq(claimLog.scribeId, scribeId), gte(claimLog.createdAt, sinceIso))).get(),
    d
      .select({ n: sql<number>`count(*)` })
      .from(timeOffRequests)
      .where(and(eq(timeOffRequests.orgId, orgId), eq(timeOffRequests.scribeId, scribeId), inArray(timeOffRequests.status, ["approved", "finding_coverage"]), gte(timeOffRequests.startDate, since)))
      .get(),
    d.select({ n: sql<number>`count(*)` }).from(kudos).where(and(eq(kudos.orgId, orgId), eq(kudos.scribeId, scribeId), gte(kudos.createdAt, sinceIso))).get(),
  ]);
  const top = (key: "provider" | "site") => {
    const m = new Map<string, number>();
    for (const w of worked) m.set(w[key], (m.get(w[key]) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n);
  };
  const hours = worked.reduce((h, w) => h + Math.max(0, (Date.parse(w.endsAt) - Date.parse(w.startsAt)) / 3_600_000), 0);
  return {
    name: s.name,
    startDate: s.startDate,
    lastDayAvailable: s.lastDayAvailable,
    active: s.active,
    inTraining: !!s.soloFrom && s.soloFrom > today,
    onProbation: s.onProbation,
    languages: s.languages ?? [],
    since,
    shifts: worked.length,
    hours: Math.round(hours),
    callOuts: Number(outs?.n ?? 0),
    pickups: Number(req?.n ?? 0) + Number(claims?.n ?? 0),
    timeOffRequests: Number(off?.n ?? 0),
    kudos: Number(thanks?.n ?? 0),
    topProviders: top("provider"),
    topSites: top("site"),
  };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The same facts as a plain paragraph: the fallback, and what the AI is asked to stay true to. */
export function factsParagraph(f: ScribeFacts): string {
  const parts = [
    `${f.name}${f.startDate ? ` started on ${f.startDate}` : " has no start date on file"}${f.active ? "" : " and is no longer active"}.`,
    `Since ${f.since} they worked ${plural(f.shifts, "shift")} (about ${f.hours} hours)${f.topSites.length ? `, mostly at ${f.topSites.join(", ")}` : ""}${f.topProviders.length ? ` with ${f.topProviders.join(", ")}` : ""}.`,
    `They picked up ${plural(f.pickups, "open shift")}, called out ${f.callOuts === 1 ? "once" : `${f.callOuts} times`}, took ${plural(f.timeOffRequests, "time off request")} and received ${f.kudos} kudos.`,
  ];
  if (f.languages.length) parts.push(`They speak ${f.languages.join(", ")}.`);
  if (f.inTraining) parts.push("They are still in training.");
  if (f.onProbation) parts.push("They are on probation.");
  if (f.lastDayAvailable) parts.push(`Their last day available is ${f.lastDayAvailable}.`);
  return parts.join(" ");
}

export async function summarizeScribe(ai: AiRunner | undefined, f: ScribeFacts): Promise<ScribeSummary> {
  const facts = factsParagraph(f);
  if (!ai) return { text: facts, facts: f, byAi: false };
  try {
    const out = await ai.run(AI_MODEL, {
      messages: [
        {
          role: "system",
          content:
            "You write one short, neutral paragraph (60 to 110 words) about a medical scribe's work record for their manager, " +
            "for a performance review or a reference. Use only the facts given; do not invent numbers, praise or problems. " +
            "No headings, no bullet points, no patient information.",
        },
        { role: "user", content: `Facts as JSON:\n${JSON.stringify(f)}\n\nPlain version:\n${facts}` },
      ],
      temperature: 0.2,
      max_tokens: 300,
    });
    const text = (out as { response?: unknown } | null)?.response;
    if (typeof text !== "string" || text.trim().length < 40) throw new Error("empty");
    return { text: text.trim().slice(0, 1200), facts: f, byAi: true };
  } catch {
    return { text: facts, facts: f, byAi: false };
  }
}
