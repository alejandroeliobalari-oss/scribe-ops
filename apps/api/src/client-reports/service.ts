/**
 * Clients, the new site checklist, scribe intros, live Google Sheet reports, publish times
 * and the daily job for round-two workstream 6 (docs/adr/0030).
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  INTRO_DAYS_AHEAD,
  anchorLevel,
  ReportSpec,
  introEmail,
  providersInScope,
  seesAllDivisions,
  siteChecklistItems,
  type ClientInput,
  type ExportTable,
  type ScribeIntroView,
  type SiteChecklistView,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { addNode, deleteNode, ensureStructure, patchNode, setSiteNodes } from "../structure/service";
import type { Bindings } from "../env";
import { addDays, dateIn } from "../assistant/util";
import { localDay, orgOffsetMinutes } from "../metrics/reports";
import { deliver } from "../email/outbox";
import { getReportSettings } from "../metrics/settings";
import { notify, recipients, SENIOR_MANAGERS } from "../notifications/notify";
import { subscribe } from "../events/bus";
import { updateIds } from "../shifts/publishing";
import { GoogleApiError, GoogleNotConnectedError, googleFetch } from "../google/token";
import { exportToSheets } from "../export/sheets";
import { commitmentStatuses, runReport, type Scope } from "./load";
import { orgZone } from "../org-zone";
import { orgRowsForRun } from "../ops/org-batch";

const { clients, clientSites, sites, shifts, providers, scribes, scribeIntros, savedReports, liveSheetReports } = schema;

// ---------------------------------------------------------------------------
// Clients (PRO3).

export async function listClients(d: DB, orgId: string) {
  const [rows, links] = await Promise.all([
    d.select({ id: clients.id, name: clients.name, internal: clients.internal }).from(clients).where(eq(clients.orgId, orgId)).orderBy(asc(clients.name)),
    d.select({ clientId: clientSites.clientId, id: sites.id, name: sites.name }).from(clientSites).innerJoin(sites, eq(sites.id, clientSites.siteId)).where(eq(clientSites.orgId, orgId)).orderBy(asc(sites.name)),
  ]);
  return rows.map(({ internal, ...c }) => ({ ...c, ...(internal ? { internal: true } : {}), sites: links.filter((l) => l.clientId === c.id).map(({ id, name }) => ({ id, name })) }));
}

/**
 * Creates or updates a Client; its Sites move here from any other Client, and Sites left out
 * leave it. Clients are Nodes of the org structure (docs/adr/0056), which keeps client_sites in
 * step. Returns null for unknown ids.
 */
export async function saveClient(d: DB, orgId: string, input: ClientInput, clientId?: string): Promise<string | null> {
  const siteIds = [...new Set(input.siteIds)];
  if (siteIds.length) {
    const known = await d.select({ id: sites.id }).from(sites).where(and(eq(sites.orgId, orgId), inArray(sites.id, siteIds)));
    if (known.length !== siteIds.length) return null;
  }
  const st = await ensureStructure(d, orgId);
  const level = anchorLevel(st.levels, "client");
  if (!level) return null;
  let cid = clientId;
  if (cid) {
    if (st.tree.levelOf.get(cid)?.id !== level.id) return null;
    await patchNode(d, orgId, cid, { name: input.name });
  } else {
    cid = await addNode(d, orgId, { levelId: level.id, name: input.name });
  }
  const now = await d.select({ siteId: clientSites.siteId, clientId: clientSites.clientId }).from(clientSites).where(eq(clientSites.orgId, orgId));
  const leaving = now.filter((x) => x.clientId === cid && !siteIds.includes(x.siteId)).map((x) => x.siteId);
  const joining = siteIds.filter((id) => !now.some((x) => x.siteId === id && x.clientId === cid));
  if (leaving.length) await setSiteNodes(d, orgId, leaving, null);
  if (joining.length) await setSiteNodes(d, orgId, joining, cid);
  return cid;
}

export async function deleteClient(d: DB, orgId: string, clientId: string): Promise<boolean> {
  const st = await ensureStructure(d, orgId);
  if (st.tree.levelOf.get(clientId)?.anchor !== "client") return false;
  await deleteNode(d, orgId, clientId);
  return true;
}

// ---------------------------------------------------------------------------
// New site checklist (PRO6).

export async function siteChecklists(d: DB, orgId: string, now = new Date()): Promise<SiteChecklistView[]> {
  const zone = await orgZone(d, orgId);
  const off = orgOffsetMinutes(zone, now);
  const today = dateIn(now, zone);
  const [rows, firsts, contacts] = await Promise.all([
    d.select({ id: sites.id, name: sites.name, checklist: sites.checklist, parking: sites.parking, clinicContact: sites.clinicContact }).from(sites).where(eq(sites.orgId, orgId)).orderBy(asc(sites.name)),
    d
      .select({ siteId: shifts.siteId, first: sql<string>`min(${shifts.startsAt})` })
      .from(shifts)
      .where(and(eq(shifts.orgId, orgId), ne(shifts.status, "cancelled")))
      .groupBy(shifts.siteId),
    d.select({ siteId: schema.clinicContacts.siteId }).from(schema.clinicContacts).where(eq(schema.clinicContacts.orgId, orgId)),
  ]);
  const first = new Map(firsts.map((f) => [f.siteId, localDay(f.first, off)]));
  const withContact = new Set(contacts.map((c) => c.siteId));
  return rows.map((s) => {
    const items = siteChecklistItems(s.checklist ?? {}, { parking: !!s.parking?.trim(), clinicContact: !!s.clinicContact?.trim() || withContact.has(s.id) });
    const f = first.get(s.id) ?? null;
    return { siteId: s.id, name: s.name, items, done: items.filter((i) => i.done).length, total: items.length, firstShift: f, isNew: !f || f >= today };
  });
}

export async function tickSiteChecklist(d: DB, orgId: string, siteId: string, key: string, done: boolean, now = new Date()): Promise<boolean> {
  const zone = await orgZone(d, orgId);
  const s = await d.select({ checklist: sites.checklist }).from(sites).where(and(eq(sites.id, siteId), eq(sites.orgId, orgId))).get();
  if (!s) return false;
  const next = { ...(s.checklist ?? {}) };
  if (done) next[key] = dateIn(now, zone);
  else delete next[key];
  await d.update(sites).set({ checklist: next }).where(and(eq(sites.id, siteId), eq(sites.orgId, orgId)));
  return true;
}

// ---------------------------------------------------------------------------
// Scribe intro to a provider (PRO8).

const DAY_NAMES = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const listDays = (days: number[]) => {
  const n = [...new Set(days)].sort().map((d) => DAY_NAMES[d]!);
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
};

interface IntroCandidate {
  providerId: string;
  providerName: string;
  providerEmail: string | null;
  scribeId: string;
  scribeName: string;
  firstShift: string;
  siteName: string;
  weekdays: number[];
}

/**
 * New regular scribes: a Weekly Pattern's Scribe whose first upcoming Shift with that Provider
 * comes before any Shift they've worked with them. One intro per Provider and Scribe, ever.
 */
export async function introCandidates(d: DB, orgId: string, opts: { providerId?: string; scope?: Scope } = {}, now = new Date()): Promise<IntroCandidate[]> {
  const zone = await orgZone(d, orgId);
  const today = dateIn(now, zone);
  const nowStr = now.toISOString();
  const off = orgOffsetMinutes(zone, now);
  const pats = await d
    .select({
      id: schema.weeklyPatterns.id,
      providerId: schema.weeklyPatterns.providerId,
      scribeId: schema.weeklyPatterns.scribeId,
      weekdays: schema.weeklyPatterns.weekdays,
      providerName: providers.name,
      providerEmail: providers.email,
      scribeName: scribes.name,
      siteName: sites.name,
    })
    .from(schema.weeklyPatterns)
    .innerJoin(providers, eq(providers.id, schema.weeklyPatterns.providerId))
    .innerJoin(scribes, eq(scribes.id, schema.weeklyPatterns.scribeId))
    .innerJoin(sites, eq(sites.id, schema.weeklyPatterns.siteId))
    .where(
      and(
        eq(schema.weeklyPatterns.orgId, orgId),
        isNotNull(schema.weeklyPatterns.scribeId),
        or(isNull(schema.weeklyPatterns.validUntil), gte(schema.weeklyPatterns.validUntil, today)),
        opts.providerId ? eq(schema.weeklyPatterns.providerId, opts.providerId) : undefined,
        opts.scope && opts.scope !== "all" ? (opts.scope.length ? inArray(schema.weeklyPatterns.providerId, opts.scope) : sql`0`) : undefined,
      ),
    );
  if (!pats.length) return [];
  const sent = new Set(
    (await d.select({ p: scribeIntros.providerId, s: scribeIntros.scribeId }).from(scribeIntros).where(eq(scribeIntros.orgId, orgId))).map((r) => `${r.p}|${r.s}`),
  );
  const out = new Map<string, IntroCandidate>();
  for (const p of pats) {
    const key = `${p.providerId}|${p.scribeId}`;
    if (sent.has(key) || out.has(key)) continue;
    const [past, next] = await Promise.all([
      d
        .select({ id: shifts.id })
        .from(shifts)
        .where(and(eq(shifts.orgId, orgId), eq(shifts.providerId, p.providerId), eq(shifts.scribeId, p.scribeId!), eq(shifts.status, "assigned"), lt(shifts.startsAt, nowStr)))
        .limit(1)
        .get(),
      d
        .select({ startsAt: sql<string>`min(${shifts.startsAt})` })
        .from(shifts)
        .where(and(eq(shifts.orgId, orgId), eq(shifts.providerId, p.providerId), eq(shifts.scribeId, p.scribeId!), eq(shifts.status, "assigned"), gte(shifts.startsAt, nowStr)))
        .get(),
    ]);
    if (past || !next?.startsAt) continue;
    out.set(key, {
      providerId: p.providerId,
      providerName: p.providerName,
      providerEmail: p.providerEmail,
      scribeId: p.scribeId!,
      scribeName: p.scribeName,
      firstShift: localDay(next.startsAt, off),
      siteName: p.siteName,
      weekdays: p.weekdays ?? [],
    });
  }
  return [...out.values()].sort((a, b) => a.firstShift.localeCompare(b.firstShift));
}

export async function sendIntro(env: Bindings, orgId: string, c: IntroCandidate, sentBy: string | null): Promise<"sent" | "needs_manual" | "failed" | "no_email" | "already"> {
  if (!c.providerEmail) return "no_email";
  const d = db(env.DB);
  const org = await d.select({ name: schema.orgs.name }).from(schema.orgs).where(eq(schema.orgs.id, orgId)).get();
  const mail = introEmail({ providerName: c.providerName, scribeName: c.scribeName, firstShift: c.firstShift, siteName: c.siteName, weekdays: listDays(c.weekdays), orgName: org?.name ?? "Your scribe team" });
  // Claim the pair first, so two runs never send twice.
  const id = newId("sin");
  const claimed = await d
    .insert(scribeIntros)
    .values({ id, orgId, providerId: c.providerId, scribeId: c.scribeId, firstShift: c.firstShift, status: "failed" })
    .onConflictDoNothing()
    .returning({ id: scribeIntros.id });
  if (!claimed.length) return "already";
  const res = await deliver(env, {
    orgId,
    kind: "scribe_intro",
    to: c.providerEmail,
    toName: c.providerName,
    subject: mail.subject,
    body: mail.body,
    subjectId: c.scribeId,
    dedupeKey: `intro:${c.providerId}:${c.scribeId}`,
    sentBy,
  });
  const status = res.status === "sent" ? "sent" : res.status === "needs_manual" ? "needs_manual" : "failed";
  await d.update(scribeIntros).set({ status, outboxId: res.outboxId, sentAt: status === "sent" ? nowIso() : null }).where(eq(scribeIntros.id, id));
  return status;
}

export async function providerIntros(d: DB, orgId: string, providerId: string, now = new Date()): Promise<ScribeIntroView[]> {
  const zone = await orgZone(d, orgId);
  const today = dateIn(now, zone);
  const [done, upcoming, p] = await Promise.all([
    d
      .select({ scribeId: scribeIntros.scribeId, scribeName: scribes.name, firstShift: scribeIntros.firstShift, status: scribeIntros.status, sentAt: scribeIntros.sentAt, createdAt: scribeIntros.createdAt })
      .from(scribeIntros)
      .innerJoin(scribes, eq(scribes.id, scribeIntros.scribeId))
      .where(and(eq(scribeIntros.orgId, orgId), eq(scribeIntros.providerId, providerId))),
    introCandidates(d, orgId, { providerId }, now),
    d.select({ name: providers.name }).from(providers).where(and(eq(providers.id, providerId), eq(providers.orgId, orgId))).get(),
  ]);
  const provider = { id: providerId, name: p?.name ?? "" };
  return [
    ...upcoming.map((c) => ({
      scribe: { id: c.scribeId, name: c.scribeName },
      provider,
      firstShift: c.firstShift,
      site: c.siteName,
      state: (!c.providerEmail ? "no_email" : c.firstShift <= addDays(today, INTRO_DAYS_AHEAD) ? "due" : "scheduled") as ScribeIntroView["state"],
      sentAt: null,
    })),
    ...done.map((r) => ({ scribe: { id: r.scribeId, name: r.scribeName }, provider, firstShift: r.firstShift, site: "", state: r.status, sentAt: r.sentAt ?? r.createdAt })),
  ];
}

// ---------------------------------------------------------------------------
// Live Google Sheet reports (MET2).

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

function sheetError(err: unknown): string {
  if (err instanceof GoogleNotConnectedError) return "Google isn't connected. Connect it in Settings > Email.";
  if (err instanceof GoogleApiError) {
    if (err.status === 404) return "The Google Sheet was deleted or can't be found. Turn the live sheet off and on again to make a new one.";
    if (err.status === 403) return "Roster can't write to this Google Sheet. Reconnect Google in Settings > Email.";
    return "Google Sheets didn't answer. Roster will try again tonight.";
  }
  return "Something went wrong refreshing the sheet. Roster will try again tonight.";
}

/** Rewrites the sheet's Data tab with the report, plus a line saying when it was refreshed. */
async function writeSheet(env: Bindings, orgId: string, spreadsheetId: string, table: ExportTable, at: Date) {
  await googleFetch(env, orgId, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent("Data")}:clear`, { method: "POST", body: "{}" });
  const values = [table.columns, ...table.rows.map((r) => r.map((v) => (v === null ? "" : v))), [], [`Refreshed by Roster ${at.toISOString().slice(0, 16).replace("T", " ")} UTC`]];
  await googleFetch(env, orgId, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent("Data!A1")}?valueInputOption=RAW`, {
    method: "PUT",
    body: JSON.stringify({ range: "Data!A1", majorDimension: "ROWS", values }),
  });
}

/** The Division scope of the manager who turned the live sheet on (senior roles see all). */
async function scopeOfUser(d: DB, orgId: string, userId: string | null): Promise<Scope> {
  if (!userId) return "all";
  const u = await d.select({ role: schema.users.role }).from(schema.users).where(and(eq(schema.users.id, userId), eq(schema.users.orgId, orgId))).get();
  if (!u || seesAllDivisions(u.role)) return u ? "all" : [];
  const [divs, provs] = await Promise.all([
    d.select({ id: schema.managerDivisions.divisionId }).from(schema.managerDivisions).where(eq(schema.managerDivisions.userId, userId)),
    d.select({ id: providers.id, divisionId: providers.divisionId }).from(providers).where(eq(providers.orgId, orgId)),
  ]);
  return providersInScope(u.role, divs.map((x) => x.id), provs);
}

const toTable = (r: { title: string; columns: string[]; rows: ExportTable["rows"] }): ExportTable => ({ title: r.title.slice(0, 120), columns: r.columns.map((c) => c || "Group"), rows: r.rows });

export async function startLiveSheet(env: Bindings, orgId: string, reportId: string, scope: Scope, userId: string, now = new Date()) {
  const d = db(env.DB);
  const rep = await d.select().from(savedReports).where(and(eq(savedReports.id, reportId), eq(savedReports.orgId, orgId))).get();
  if (!rep) return null;
  const existing = await d.select().from(liveSheetReports).where(eq(liveSheetReports.savedReportId, reportId)).get();
  if (existing) return existing;
  const result = await runReport(d, orgId, scope, ReportSpec.parse(rep.spec), rep.name, now);
  const created = await exportToSheets(env, orgId, toTable(result));
  const row = { id: newId("lsr"), orgId, savedReportId: reportId, spreadsheetId: created.spreadsheetId, url: created.url, createdBy: userId, lastRefreshedAt: nowIso(), lastError: null };
  await d.insert(liveSheetReports).values(row);
  return row;
}

export async function refreshLiveSheet(env: Bindings, orgId: string, liveId: string, now = new Date()): Promise<{ ok: boolean; error: string | null }> {
  const d = db(env.DB);
  const live = await d
    .select({ id: liveSheetReports.id, spreadsheetId: liveSheetReports.spreadsheetId, createdBy: liveSheetReports.createdBy, name: savedReports.name, spec: savedReports.spec })
    .from(liveSheetReports)
    .innerJoin(savedReports, eq(savedReports.id, liveSheetReports.savedReportId))
    .where(and(eq(liveSheetReports.id, liveId), eq(liveSheetReports.orgId, orgId)))
    .get();
  if (!live) return { ok: false, error: "not_found" };
  try {
    const result = await runReport(d, orgId, await scopeOfUser(d, orgId, live.createdBy), ReportSpec.parse(live.spec), live.name, now);
    await writeSheet(env, orgId, live.spreadsheetId, toTable(result), now);
    await d.update(liveSheetReports).set({ lastRefreshedAt: nowIso(), lastError: null }).where(eq(liveSheetReports.id, liveId));
    return { ok: true, error: null };
  } catch (err) {
    const msg = sheetError(err);
    await d.update(liveSheetReports).set({ lastError: msg }).where(eq(liveSheetReports.id, liveId));
    return { ok: false, error: msg };
  }
}

// ---------------------------------------------------------------------------
// Publish lead time (MET6): remember when drafts were published.

subscribe("schedule.published", async (e, { env, orgId }) => {
  if (e.shiftIds.length) await updateIds(db(env.DB), orgId, e.shiftIds, { publishedAt: nowIso() });
});

// ---------------------------------------------------------------------------
// Daily job (the existing daily Cron Trigger; free plan allows no new ones).

/** Chief Scribes of a Provider's Division plus senior roles. */
async function managersOfProvider(env: Bindings, orgId: string, providerId: string): Promise<string[]> {
  const d = db(env.DB);
  const chiefs = await d
    .select({ id: schema.managerDivisions.userId })
    .from(providers)
    .innerJoin(schema.managerDivisions, eq(schema.managerDivisions.divisionId, providers.divisionId))
    .innerJoin(schema.users, eq(schema.users.id, schema.managerDivisions.userId))
    .where(and(eq(providers.id, providerId), eq(providers.orgId, orgId), isNull(schema.users.removedAt)));
  return [...new Set([...(await recipients(env, orgId, SENIOR_MANAGERS)), ...chiefs.map((c) => c.id)])];
}

export async function runClientReportsDaily(env: Bindings, now = new Date()): Promise<void> {
  const d = db(env.DB);
  for (const { id: orgId } of await orgRowsForRun(env, "client-reports")) {
    const today = dateIn(now, await orgZone(d, orgId));
    // Coverage commitments tracking below target: at most one alert a week per commitment.
    const week = Math.ceil(Number(today.slice(8, 10)) / 7);
    for (const c of (await commitmentStatuses(d, orgId, "all", now)).filter((x) => x.state === "at_risk").slice(0, 20)) {
      const pct = c.projected === null ? "—" : `${Math.round(c.projected * 100)}%`;
      const to = c.kind === "provider" ? { userIds: await managersOfProvider(env, orgId, c.targetId) } : SENIOR_MANAGERS;
      await notify(env, {
        orgId,
        to,
        kind: "coverage_commitment",
        title: `${c.name} is tracking below its ${c.targetPct}% coverage target`,
        body: `${pct} of this month's shifts have a scribe so far. ${c.shortBy} more ${c.shortBy === 1 ? "shift needs" : "shifts need"} one to reach the target.`,
        link: "/metrics#commitments",
        dedupeKey: `commitment:${c.id}:${c.month}:w${week}`,
      });
    }

    // New site checklist: remind senior roles once when the first shift is within 14 days.
    for (const s of (await siteChecklists(d, orgId, now)).filter((x) => x.isNew && x.firstShift && x.firstShift <= addDays(today, 14) && x.done < x.total).slice(0, 20)) {
      const missing = s.items.filter((i) => !i.done).map((i) => i.label.toLowerCase());
      await notify(env, {
        orgId,
        to: SENIOR_MANAGERS,
        kind: "site_checklist",
        title: `${s.name} starts on ${s.firstShift} and its checklist isn't done`,
        body: `Still to do: ${missing.join(", ")}.`,
        link: "/sites?checklist=1",
        dedupeKey: `site-checklist:${s.siteId}:${s.firstShift}`,
      });
    }

    // Scribe intros due in the next week (20 a day keeps each run light).
    // They email Providers, so they wait for Settings > Reports; a manager can still send one by hand.
    const due = !(await getReportSettings(d, orgId)).scribeIntrosOn ? [] : (await introCandidates(d, orgId, {}, now)).filter((c) => c.providerEmail && c.firstShift <= addDays(today, INTRO_DAYS_AHEAD)).slice(0, 20);
    for (const c of due) await sendIntro(env, orgId, c, null);

    // Live Google Sheet reports, oldest first, a few a night.
    const lives = await d
      .select({ id: liveSheetReports.id })
      .from(liveSheetReports)
      .where(and(eq(liveSheetReports.orgId, orgId), or(isNull(liveSheetReports.lastRefreshedAt), lt(liveSheetReports.lastRefreshedAt, `${today}T00:00:00.000Z`))))
      .orderBy(asc(liveSheetReports.lastRefreshedAt))
      .limit(5);
    for (const l of lives) await refreshLiveSheet(env, orgId, l.id, now);
  }
}

