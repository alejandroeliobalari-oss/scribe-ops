/**
 * Ask Roster (AI2, docs/adr/0031): a manager asks a plain-English question; Roster reads it as
 * one of a fixed set of questions (AskPlan), answers it with an ordinary query limited to the
 * manager's Divisions, and Workers AI only words the computed answer (docs/adr/0020). Read-only:
 * nothing here writes. Without the AI, the keyword reading and the plain sentence are used.
 */
import { and, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import {
  ASK_INTENTS,
  ASK_INTENT_LABELS,
  ASK_RANGES,
  ASK_RANGE_LABELS,

  planQuestion,
  rangeDates,
  zonedTimeToUtc,
  type AskAnswer,
  type AskPlan,
  type AskVocabulary,
  type TodayRow,
} from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { AI_MODEL, readResponse, type AiRunner } from "../assistant/extract";
import { cleanOutput } from "../assistant/scrub";
import { addDays, dateIn} from "../assistant/util";
import { shiftWhen } from "../activity/record";
import { missingClockIns } from "../attendance/service";
import { approvalCounts } from "./today";
import { inScope, seesProvider, type Viewer } from "./scope";
import { orgZone } from "../org-zone";

const { shifts, scribes, providers, sites } = schema;
const SHOW = 15;

export async function vocabulary(d: DB, v: Viewer): Promise<AskVocabulary> {
  const [s, p, l] = await Promise.all([
    d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(and(eq(scribes.orgId, v.orgId), eq(scribes.active, true))).limit(1000),
    d.select({ id: providers.id, name: providers.name }).from(providers).where(and(eq(providers.orgId, v.orgId), inScope(v, providers.id))).limit(1000),
    d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, v.orgId)).limit(500),
  ]);
  return { scribes: s, providers: p, sites: l };
}

const PLAN_SCHEMA = {
  type: "object",
  properties: {
    intent: { type: "string", enum: [...ASK_INTENTS, "none"] },
    range: { type: "string", enum: [...ASK_RANGES] },
    scribeId: { type: "string" },
    providerId: { type: "string" },
    siteId: { type: "string" },
  },
  required: ["intent", "range"],
} as const;

/** Names whose words appear in the question, so the prompt lists only what matters. */
function candidates<T extends { id: string; name: string }>(q: string, list: T[]): T[] {
  const words = new Set(q.toLowerCase().replace(/['’]s\b/g, "").split(/[^a-z0-9-]+/).filter((w) => w.length >= 3));
  return list.filter((p) => p.name.toLowerCase().replace(/^dr\.?\s+/, "").split(/[^a-z0-9-]+/).some((w) => w.length >= 3 && words.has(w))).slice(0, 15);
}

/** The AI's reading of the question, checked against what we listed. Null when it can't say. */
export async function aiPlan(ai: AiRunner, question: string, vocab: AskVocabulary, today: string): Promise<AskPlan | null> {
  const list = (title: string, items: { id: string; name: string }[]) => `${title}:\n${items.map((i) => `- ${i.id}: ${i.name}`).join("\n") || "(none)"}`;
  const sc = candidates(question, vocab.scribes);
  const pr = candidates(question, vocab.providers);
  const si = candidates(question, vocab.sites);
  const system = `You read a scheduling manager's question about medical scribe shifts and pick which ready-made report answers it, as JSON. You never answer it yourself.
Reports (intent):
${ASK_INTENTS.map((i) => `- ${i}: ${ASK_INTENT_LABELS[i]}`).join("\n")}
- none: none of these answers it.
Ranges: ${ASK_RANGES.join(", ")}. Today is ${today}. Pick the range the question means; default to the nearest sensible one.
Set scribeId, providerId or siteId only when the question names one, copying the id exactly from these lists:
${list("Scribes", sc)}
${list("Providers", pr)}
${list("Sites", si)}`;
  const out = await ai.run(AI_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: question },
    ],
    response_format: { type: "json_schema", json_schema: PLAN_SCHEMA },
    temperature: 0,
    max_tokens: 200,
  });
  const raw = readResponse(out) as Partial<Record<string, string>> | null;
  if (!raw || !ASK_INTENTS.includes(raw.intent as AskPlan["intent"])) return null;
  const pick = (id: string | undefined, items: { id: string }[]) => (id && items.some((i) => i.id === id) ? id : null);
  return {
    intent: raw.intent as AskPlan["intent"],
    range: ASK_RANGES.includes(raw.range as AskPlan["range"]) ? (raw.range as AskPlan["range"]) : "next_7_days",
    scribeId: pick(raw.scribeId, sc),
    providerId: pick(raw.providerId, pr),
    siteId: pick(raw.siteId, si),
  };
}

/** Workers AI with a time limit: a slow or missing model falls back to the plain answer. */
export function timed<T>(p: Promise<T>, ms = 6000): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("ai_timeout")), ms))]);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface Computed {
  facts: string;
  rows: TodayRow[];
  total: number;
}

/** Runs the plan. Every query is limited to the viewer's Providers. */
export async function computeAnswer(d: DB, v: Viewer, plan: AskPlan, vocab: AskVocabulary, now: Date): Promise<Computed> {
  const zone = await orgZone(d, v.orgId);
  const today = dateIn(now, zone);
  const { from, to } = rangeDates(plan.range, today);
  const fromIso = zonedTimeToUtc(from, "00:00", zone);
  const toIso = zonedTimeToUtc(addDays(to, 1), "00:00", zone);
  const when = ASK_RANGE_LABELS[plan.range];
  const nameOf = (list: { id: string; name: string }[], id: string | null) => (id ? list.find((x) => x.id === id)?.name ?? null : null);
  const scribe = nameOf(vocab.scribes, plan.scribeId);
  const provider = nameOf(vocab.providers, plan.providerId);
  const site = nameOf(vocab.sites, plan.siteId);
  const where = [site && `at ${site}`, provider && `for ${provider}`].filter(Boolean).join(" ");
  const inRange = and(gte(shifts.startsAt, fromIso), sql`${shifts.startsAt} < ${toIso}`);
  const filters = and(
    eq(shifts.orgId, v.orgId),
    eq(shifts.draft, false),
    inScope(v, shifts.providerId),
    plan.providerId ? eq(shifts.providerId, plan.providerId) : undefined,
    plan.siteId ? eq(shifts.siteId, plan.siteId) : undefined,
  );
  const shiftCols = { id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, provider: providers.name, site: sites.name, tz: sites.timezone, scribe: scribes.name, status: shifts.status };
  const shiftQuery = (extra: ReturnType<typeof and>) =>
    d
      .select(shiftCols)
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
      .where(and(filters, inRange, extra))
      .orderBy(shifts.startsAt)
      .limit(300);
  const shiftRow = (r: { id: string; startsAt: string; provider: string; site: string; tz: string | null; scribe: string | null }, title: string): TodayRow => ({
    id: r.id,
    title,
    detail: `${shiftWhen(r.startsAt, r.tz ?? zone)} · ${r.site}`,
    link: `/?view=day&date=${dateIn(new Date(r.startsAt), zone)}&shift=${r.id}`,
  });

  switch (plan.intent) {
    case "open_shifts": {
      const rows = await shiftQuery(eq(shifts.status, "open"));
      return { total: rows.length, rows: rows.map((r) => shiftRow(r, r.provider)), facts: rows.length ? `${plural(rows.length, "open shift")} ${when}${where ? ` ${where}` : ""}.` : `No open shifts ${when}${where ? ` ${where}` : ""}.` };
    }
    case "who_works":
    case "scribe_schedule": {
      const rows = await shiftQuery(and(eq(shifts.status, "assigned"), plan.scribeId ? eq(shifts.scribeId, plan.scribeId) : undefined));
      const people = new Set(rows.map((r) => r.scribe));
      const facts = scribe
        ? rows.length
          ? `${scribe} has ${plural(rows.length, "shift")} ${when}${where ? ` ${where}` : ""}.`
          : `${scribe} has no shifts ${when}${where ? ` ${where}` : ""}.`
        : rows.length
          ? `${plural(people.size, "scribe")} working ${plural(rows.length, "shift")} ${when}${where ? ` ${where}` : ""}.`
          : `Nobody is scheduled ${when}${where ? ` ${where}` : ""}.`;
      return { total: rows.length, rows: rows.map((r) => shiftRow(r, scribe ? r.provider : `${r.scribe} · ${r.provider}`)), facts };
    }
    case "call_outs": {
      const co = schema.callOuts;
      const rows = await d
        .select({ id: co.id, date: co.date, scribe: scribes.name, provider: providers.name, site: sites.name, status: co.status })
        .from(co)
        .innerJoin(shifts, eq(shifts.id, co.shiftId))
        .innerJoin(providers, eq(providers.id, shifts.providerId))
        .innerJoin(sites, eq(sites.id, shifts.siteId))
        .innerJoin(scribes, eq(scribes.id, co.scribeId))
        .where(and(filters, eq(co.orgId, v.orgId), gte(co.date, from), lte(co.date, to), inArray(co.status, ["awaiting_chief", "approved", "attested"]), plan.scribeId ? eq(co.scribeId, plan.scribeId) : undefined))
        .orderBy(co.date)
        .limit(300);
      const who = scribe ?? `${plural(new Set(rows.map((r) => r.scribe)).size, "scribe")}`;
      return {
        total: rows.length,
        rows: rows.map((r) => ({ id: r.id, title: r.scribe, detail: `${r.date} · ${r.provider} · ${r.site}`, link: "/coverage" })),
        facts: rows.length ? `${plural(rows.length, "call-out")} ${when}${where ? ` ${where}` : ""}, by ${who}.` : `No call-outs ${when}${where ? ` ${where}` : ""}${scribe ? ` by ${scribe}` : ""}.`,
      };
    }
    case "time_off": {
      const to2 = schema.timeOffRequests;
      const rows = await d
        .select({ id: to2.id, scribe: scribes.name, start: to2.startDate, end: to2.endDate, status: to2.status, startTime: to2.startTime })
        .from(to2)
        .innerJoin(scribes, eq(scribes.id, to2.scribeId))
        .where(and(eq(to2.orgId, v.orgId), lte(to2.startDate, to), gte(to2.endDate, from), inArray(to2.status, ["approved", "finding_coverage", "pending_leave"]), plan.scribeId ? eq(to2.scribeId, plan.scribeId) : undefined))
        .orderBy(to2.startDate)
        .limit(300);
      return {
        total: rows.length,
        rows: rows.map((r) => ({ id: r.id, title: r.scribe, detail: `${r.start === r.end ? r.start : `${r.start} to ${r.end}`}${r.startTime ? " (part of the day)" : ""}${r.status === "approved" ? "" : r.status === "pending_leave" ? " · leave pending" : " · finding coverage"}`, link: "/time-off" })),
        facts: rows.length ? `${plural(new Set(rows.map((r) => r.scribe)).size, "scribe")} off ${when}.` : `${scribe ?? "Nobody"} ${scribe ? "isn't" : "is"} off ${when}.`,
      };
    }
    case "not_clocked_in": {
      const missing = await missingClockIns(d, v.orgId, now.getTime());
      const info = missing.length
        ? await d
            .select({ id: shifts.id, providerId: shifts.providerId, provider: providers.name, siteId: shifts.siteId })
            .from(shifts)
            .innerJoin(providers, eq(providers.id, shifts.providerId))
            .where(inArray(shifts.id, missing.slice(0, 80).map((m) => m.shiftId)))
        : [];
      const byId = new Map(info.map((i) => [i.id, i]));
      const mine = missing.filter((m) => {
        const i = byId.get(m.shiftId);
        return i && seesProvider(v, i.providerId) && (!plan.providerId || i.providerId === plan.providerId) && (!plan.siteId || i.siteId === plan.siteId);
      });
      return {
        total: mine.length,
        rows: mine.map((m) => ({ id: m.shiftId, title: m.scribeName, detail: `${byId.get(m.shiftId)!.provider} · started ${shiftWhen(m.startsAt, zone)}`, link: `/?shift=${m.shiftId}` })),
        facts: mine.length ? `${plural(mine.length, "scribe")} hasn't clocked in to a shift that started.` : "Everyone whose shift has started has clocked in.",
      };
    }
    case "late": {
      const ar = schema.attendanceRecords;
      const rows = await d
        .select({ id: ar.id, scribe: scribes.name, minutes: ar.lateMinutes, startsAt: shifts.startsAt, provider: providers.name, tz: sites.timezone })
        .from(ar)
        .innerJoin(shifts, eq(shifts.id, ar.shiftId))
        .innerJoin(providers, eq(providers.id, shifts.providerId))
        .innerJoin(sites, eq(sites.id, shifts.siteId))
        .innerJoin(scribes, eq(scribes.id, ar.scribeId))
        .where(and(filters, inRange, eq(ar.orgId, v.orgId), sql`(${ar.status} = 'late' or ${ar.lateMinutes} > 0)`, plan.scribeId ? eq(ar.scribeId, plan.scribeId) : undefined))
        .orderBy(shifts.startsAt)
        .limit(300);
      return {
        total: rows.length,
        rows: rows.map((r) => ({ id: r.id, title: r.scribe, detail: `${r.minutes ? `${r.minutes} min late · ` : ""}${shiftWhen(r.startsAt, r.tz ?? zone)} · ${r.provider}`, link: "/attendance" })),
        facts: rows.length ? `${plural(rows.length, "late arrival")} ${when}${where ? ` ${where}` : ""}${scribe ? ` for ${scribe}` : ""}.` : `No late arrivals ${when}${where ? ` ${where}` : ""}${scribe ? ` for ${scribe}` : ""}.`,
      };
    }
    case "fill_rate": {
      const rows = await d
        .select({ status: shifts.status, n: sql<number>`count(*)` })
        .from(shifts)
        .where(and(filters, inRange, ne(shifts.status, "cancelled")))
        .groupBy(shifts.status);
      const total = rows.reduce((s, r) => s + Number(r.n), 0);
      const filled = Number(rows.find((r) => r.status === "assigned")?.n ?? 0);
      const pct = total ? Math.round((filled / total) * 100) : 0;
      return {
        total: 0,
        rows: [],
        facts: total ? `${pct}% covered ${when}${where ? ` ${where}` : ""}: ${filled} of ${plural(total, "shift")} have a scribe, ${total - filled} open.` : `No shifts ${when}${where ? ` ${where}` : ""}.`,
      };
    }
    case "hours": {
      const rows = await shiftQuery(and(eq(shifts.status, "assigned"), plan.scribeId ? eq(shifts.scribeId, plan.scribeId) : undefined));
      const by = new Map<string, number>();
      for (const r of rows) by.set(r.scribe ?? "", (by.get(r.scribe ?? "") ?? 0) + Math.max(0, (Date.parse(r.endsAt) - Date.parse(r.startsAt)) / 3_600_000));
      const total = [...by.values()].reduce((a, b) => a + b, 0);
      const top = [...by.entries()].sort((a, b) => b[1] - a[1]);
      return {
        total: top.length,
        rows: top.map(([name, h], i) => ({ id: `h${i}`, title: name, detail: `${Math.round(h * 10) / 10} hours`, link: null })),
        facts: scribe ? `${scribe}: ${Math.round(total * 10) / 10} scheduled hours ${when}${where ? ` ${where}` : ""}.` : `${Math.round(total)} scheduled hours across ${plural(top.length, "scribe")} ${when}${where ? ` ${where}` : ""}.`,
      };
    }
    case "approvals": {
      const a = await approvalCounts(d, v, now);
      const n = a.reduce((s, x) => s + x.count, 0);
      return {
        total: a.length,
        rows: a.map((x) => ({ id: x.key, title: x.label, detail: String(x.count), link: x.link })),
        facts: n ? `${plural(n, "item")} waiting for a decision: ${a.map((x) => `${x.count} ${x.label.toLowerCase()}`).join(", ")}.` : "Nothing is waiting for a decision.",
      };
    }
  }
}

/** Words the computed answer. The facts sentence is the truth; the AI may only rephrase it. */
export async function wordAnswer(ai: AiRunner, question: string, c: Computed): Promise<string | null> {
  const sample = c.rows.slice(0, 8).map((r) => `- ${r.title}${r.detail ? ` (${r.detail})` : ""}`).join("\n");
  const out = await ai.run(AI_MODEL, {
    messages: [
      {
        role: "system",
        content:
          "You answer a scheduling manager's question in one or two short, plain sentences, using only the facts given. " +
          "Never add numbers, names or dates that aren't in the facts. No greetings, no lists, no patient information.",
      },
      { role: "user", content: `Question: ${question}\nFacts: ${c.facts}${sample ? `\nFirst rows:\n${sample}` : ""}` },
    ],
    temperature: 0.2,
    max_tokens: 120,
  });
  return cleanOutput((out as { response?: unknown } | null)?.response as string | undefined, 300) ?? null;
}

export async function ask(d: DB, ai: AiRunner | undefined, v: Viewer, question: string, now = new Date()): Promise<AskAnswer> {
  const zone = await orgZone(d, v.orgId);
  const vocab = await vocabulary(d, v);
  const keyword = planQuestion(question, vocab);
  let plan: AskPlan | null = null;
  let aiOk = !!ai;
  if (ai) {
    try {
      plan = await timed(aiPlan(ai, question, vocab, dateIn(now, zone)));
    } catch {
      aiOk = false;
    }
  }
  // The AI may miss a name the keyword reading caught; keep both.
  if (plan && keyword) {
    plan.scribeId ??= keyword.scribeId;
    plan.providerId ??= keyword.providerId;
    plan.siteId ??= keyword.siteId;
  }
  plan ??= keyword;
  if (!plan) {
    return {
      question,
      plan: null,
      heading: null,
      answer: "I can answer questions about open shifts, who is working or off, call-outs, clock-ins, lateness, coverage, hours and approvals. Try one of the examples.",
      facts: "",
      rows: [],
      more: 0,
      byAi: false,
    };
  }
  if (plan.intent === "scribe_schedule" && !plan.scribeId) plan.intent = "who_works";
  const computed = await computeAnswer(d, v, plan, vocab, now);
  let answer = computed.facts;
  let byAi = false;
  if (ai && aiOk) {
    try {
      const worded = await timed(wordAnswer(ai, question, computed));
      if (worded) {
        answer = worded;
        byAi = true;
      }
    } catch {
      /* keep the plain sentence */
    }
  }
  const nameOf = (list: { id: string; name: string }[], id: string | null) => (id ? list.find((x) => x.id === id)?.name : undefined);
  const heading = [ASK_INTENT_LABELS[plan.intent], plan.intent === "not_clocked_in" || plan.intent === "approvals" ? null : ASK_RANGE_LABELS[plan.range], nameOf(vocab.scribes, plan.scribeId), nameOf(vocab.providers, plan.providerId), nameOf(vocab.sites, plan.siteId)]
    .filter(Boolean)
    .join(" · ");
  return { question, plan, heading, answer, facts: computed.facts, rows: computed.rows.slice(0, SHOW), more: Math.max(0, computed.rows.length - SHOW), byAi };
}


