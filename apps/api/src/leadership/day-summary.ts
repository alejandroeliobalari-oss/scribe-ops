/**
 * End-of-day summaries (SEN4, docs/adr/0048). At the end of office hours (Settings > Filling shifts,
 * "Chief daily operations") each Chief Scribe gets a draft made from the day's activity in their
 * Divisions: call-outs, gaps filled and still open, check-out issues (SCR3) and client concerns
 * raised. They edit it and send it to the Senior Chief, who sees every chief's summary for a day
 * on one page. Names and counts only; never patient information.
 */
import { and, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { addDays, CHECK_OUT_ISSUE_LABEL, draftDaySummary, localDate, orgHour, orgToday, weekdayOf, type CheckOutIssue, type DaySummary, type DaySummaryFacts } from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { getChiefOpsSettings } from "../chief-ops/settings";
import { chiefsWithDivisions } from "./numbers";
import { orgZone, orgZonesForRun } from "../org-zone";

const { callOuts, shifts, providers, sites, scribes, shiftCheckOuts, clientConcerns, clients, divisions, daySummaries, users } = schema;
const HOUR = 3_600_000;

/** A wide UTC window around a local date; each row's own local date then decides. */
const around = (date: string) => ({ lo: new Date(Date.parse(`${date}T00:00:00Z`) - 14 * HOUR).toISOString(), hi: new Date(Date.parse(`${date}T00:00:00Z`) + 38 * HOUR).toISOString() });

export async function dayFacts(d: DB, orgId: string, divisionIds: string[], date: string): Promise<DaySummaryFacts> {
  const zone = await orgZone(d, orgId);
  if (!divisionIds.length) return { callOuts: [], filled: 0, stillOpen: 0, openSoon: 0, checkOutIssues: [], concerns: [] };
  const inDivs = inArray(providers.divisionId, divisionIds);
  const { lo, hi } = around(date);
  const soonHi = around(addDays(date, 2)).hi;
  const [outs, filled, open, checkOuts, concerns] = await Promise.all([
    d
      .select({ scribe: scribes.name, provider: providers.name, status: callOuts.status })
      .from(callOuts)
      .innerJoin(shifts, eq(shifts.id, callOuts.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(scribes, eq(scribes.id, callOuts.scribeId))
      .where(and(eq(callOuts.orgId, orgId), eq(callOuts.date, date), inArray(callOuts.status, ["awaiting_chief", "approved", "attested"]), inDivs))
      .orderBy(shifts.startsAt),
    d
      .select({ filledAt: shifts.filledAt })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "assigned"), isNotNull(shifts.openedAt), gte(shifts.filledAt, lo), lt(shifts.filledAt, hi), inDivs)),
    d
      .select({ startsAt: shifts.startsAt, tz: sites.timezone })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "open"), eq(shifts.draft, false), gte(shifts.startsAt, lo), lt(shifts.startsAt, soonHi), inDivs)),
    d
      .select({ scribe: scribes.name, provider: providers.name, issues: shiftCheckOuts.issues, note: shiftCheckOuts.note, createdAt: shiftCheckOuts.createdAt })
      .from(shiftCheckOuts)
      .innerJoin(shifts, eq(shifts.id, shiftCheckOuts.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(scribes, eq(scribes.id, shiftCheckOuts.scribeId))
      .where(and(eq(shiftCheckOuts.orgId, orgId), gte(shiftCheckOuts.createdAt, lo), lt(shiftCheckOuts.createdAt, hi), sql`json_array_length(${shiftCheckOuts.issues}) > 0`, inDivs)),
    d
      .select({ client: clients.name, title: clientConcerns.title })
      .from(clientConcerns)
      .innerJoin(clients, eq(clients.id, clientConcerns.clientId))
      .where(
        and(
          eq(clientConcerns.orgId, orgId),
          eq(clientConcerns.raisedOn, date),
          inArray(clientConcerns.clientId, d.select({ id: divisions.clientId }).from(divisions).where(and(inArray(divisions.id, divisionIds), isNotNull(divisions.clientId)))),
        ),
      ),
  ]);
  const openDates = open.map((o) => localDate(o.startsAt, o.tz || zone));
  return {
    callOuts: outs,
    filled: filled.filter((f) => f.filledAt && localDate(f.filledAt, zone) === date).length,
    stillOpen: openDates.filter((x) => x === date).length,
    openSoon: openDates.filter((x) => x > date && x <= addDays(date, 2)).length,
    checkOutIssues: checkOuts.filter((c) => localDate(c.createdAt, zone) === date).map((c) => ({ scribe: c.scribe, provider: c.provider, issues: c.issues, note: c.note })),
    concerns,
  };
}

const issueLabel = (k: string) => CHECK_OUT_ISSUE_LABEL[k as CheckOutIssue] ?? k;
export const draftFrom = (f: DaySummaryFacts) => draftDaySummary(f, issueLabel);

type Row = typeof daySummaries.$inferSelect;
const view = (r: Row, chiefName: string): DaySummary => ({
  id: r.id,
  userId: r.userId,
  chiefName,
  date: r.date,
  body: r.body,
  status: r.status,
  facts: r.facts as DaySummaryFacts,
  sentAt: r.sentAt,
  updatedAt: r.updatedAt,
});

/** A chief's summary for a day: the saved one, or a fresh draft (not saved until they edit or send it). */
export async function mySummary(d: DB, orgId: string, user: { userId: string; name: string; divisionIds: string[] }, date: string): Promise<DaySummary> {
  const row = await d.select().from(daySummaries).where(and(eq(daySummaries.orgId, orgId), eq(daySummaries.userId, user.userId), eq(daySummaries.date, date))).get();
  if (row) return view(row, user.name);
  const facts = await dayFacts(d, orgId, user.divisionIds, date);
  const now = new Date().toISOString();
  return { id: "new", userId: user.userId, chiefName: user.name, date, body: draftFrom(facts), status: "draft", facts, sentAt: null, updatedAt: now };
}

/** Saves a chief's summary; with send, marks it sent and tells the Senior Chiefs (or, with none, the account managers). */
export async function saveSummary(
  env: Bindings,
  orgId: string,
  user: { userId: string; name: string; divisionIds: string[] },
  date: string,
  body: string,
  send: boolean,
): Promise<DaySummary> {
  const d = db(env.DB);
  const existing = await d.select().from(daySummaries).where(and(eq(daySummaries.orgId, orgId), eq(daySummaries.userId, user.userId), eq(daySummaries.date, date))).get();
  const now = new Date().toISOString();
  const status = send || existing?.status === "sent" ? "sent" : "draft";
  if (existing) {
    await d.update(daySummaries).set({ body, status, sentAt: send && existing.status !== "sent" ? now : existing.sentAt, updatedAt: now }).where(eq(daySummaries.id, existing.id));
  } else {
    const facts = await dayFacts(d, orgId, user.divisionIds, date);
    await d.insert(daySummaries).values({ id: newId("dsm"), orgId, userId: user.userId, date, body, facts, status, sentAt: send ? now : null, updatedAt: now });
  }
  const row = (await d.select().from(daySummaries).where(and(eq(daySummaries.orgId, orgId), eq(daySummaries.userId, user.userId), eq(daySummaries.date, date))).get())!;
  if (send && existing?.status !== "sent") {
    const seniors = await d.select({ id: users.id, role: users.role }).from(users).where(and(eq(users.orgId, orgId), inArray(users.role, ["senior_chief", "account_manager"]), sql`${users.removedAt} is null`));
    const to = seniors.some((s) => s.role === "senior_chief") ? seniors.filter((s) => s.role === "senior_chief") : seniors;
    await notify(env, {
      orgId,
      to: { userIds: to.map((s) => s.id) },
      kind: "day_summary",
      title: `${user.name}'s end-of-day summary`,
      body: body.split("\n")[0]!.slice(0, 160),
      link: `/leadership?date=${date}#day`,
      dedupeKey: `day-summary:${row.id}`,
      exceptUserId: user.userId,
    });
  }
  // Editing a summary that was already sent keeps it sent, and nobody is told twice.
  return view(row, user.name);
}

/** Senior view: every chief's summary for a day, and who hasn't sent one. */
export async function summariesFor(d: DB, orgId: string, date: string, divisionIds: Set<string> | null): Promise<{ date: string; sent: DaySummary[]; waiting: { userId: string; name: string; drafted: boolean }[] }> {
  const chiefs = (await chiefsWithDivisions(d, orgId)).filter((c) => !divisionIds || c.divisionIds.some((id) => divisionIds.has(id)));
  const rows = chiefs.length ? await d.select().from(daySummaries).where(and(eq(daySummaries.orgId, orgId), eq(daySummaries.date, date), inArray(daySummaries.userId, chiefs.map((c) => c.userId)))) : [];
  const byUser = new Map(rows.map((r) => [r.userId, r]));
  return {
    date,
    sent: chiefs.flatMap((c) => {
      const r = byUser.get(c.userId);
      return r?.status === "sent" ? [view(r, c.name)] : [];
    }),
    waiting: chiefs.filter((c) => byUser.get(c.userId)?.status !== "sent").map((c) => ({ userId: c.userId, name: c.name, drafted: byUser.has(c.userId) })),
  };
}

/** Hourly: at the end of office hours on office days, each Chief Scribe's draft is saved and they're told it's ready. */
export async function runDaySummaryDrafts(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let made = 0;
  for (const { id: orgId, tz: zone } of await orgZonesForRun(env, "day-summaries")) {
    const today = orgToday(zone, now);
    const s = await getChiefOpsSettings(d, orgId);
    if (!s.officeDays.includes(weekdayOf(today)) || orgHour(zone, now) !== Number(s.officeEnd.slice(0, 2))) continue;
    for (const chief of await chiefsWithDivisions(d, orgId)) {
      const has = await d.select({ id: daySummaries.id }).from(daySummaries).where(and(eq(daySummaries.userId, chief.userId), eq(daySummaries.date, today))).get();
      if (has) continue;
      const facts = await dayFacts(d, orgId, chief.divisionIds, today);
      await d.insert(daySummaries).values({ id: newId("dsm"), orgId, userId: chief.userId, date: today, body: draftFrom(facts), facts }).onConflictDoNothing();
      made++;
      await notify(env, {
        orgId,
        to: { userIds: [chief.userId] },
        kind: "day_summary",
        title: "Your end-of-day summary is ready",
        body: "Check it, add anything else, and send it to the Senior Chief.",
        link: "/leadership#day",
        dedupeKey: `day-summary-draft:${today}`,
        noCovers: true,
      });
    }
  }
  return made;
}
