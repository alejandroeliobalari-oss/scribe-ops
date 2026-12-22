/**
 * Client tools (ideas round three, workstream 5, docs/adr/0046): the client portal's welcome and
 * monthly email choice (ONB6), asks for coverage (CLI3), the quarterly satisfaction question
 * (CLI6) and the monthly client email (CLI2). Every query filters on org_id; routes check the
 * Client (a client login's own, or one in the manager's client scope) before calling in here.
 */
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  COVERAGE_ASK_KIND_LABELS,
  PIPELINE_STAGE_LABELS,
  SATISFACTION_WINDOW_DAYS,
  askStatusFromStage,
  monthLabel,
  monthlyEmailText,
  monthlyHighlights,
  previousMonth,
  quarterOf,
  satisfactionAverage,
  satisfactionDue,
  type ClientHome,
  type ClientToolsDetail,
  type CoverageAskInput,
  type CoverageAskUpdate,
  type CoverageAskView,
  type MonthlyEmailEdit,
  type MonthlyEmailFacts,
  type MonthlyEmailView,
  type PipelineStage,
  type SatisfactionInput,
  type SatisfactionSummary,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { addDays, dateIn } from "../assistant/util";
import { AI_MODEL, type AiRunner } from "../assistant/extract";
import { notify } from "../notifications/notify";
import { deliver } from "../email/outbox";
import { InputError, accountManagersOf, addPipeline } from "../client-success/service";
import { loadClientDashboard } from "../client-portal/load";
import { clientPickLists, clientReach } from "./load";
import { getTunables } from "../tunables/service";
import { orgZone } from "../org-zone";
import { orgRowsForRun } from "../ops/org-batch";
import { companyAppUrl } from "../company/identity";

const { clients, users, clientLoginPrefs, clientCoverageAsks, clientSatisfaction, clientMonthlyEmails, clientPipeline, clientConcerns, providers, sites, tasks } = schema;

// ---------------------------------------------------------------------------
// ONB6 Welcome and CLI6 "is it time to ask?"

export async function clientHome(d: DB, orgId: string, user: { userId: string; clientId: string }, today: string): Promise<ClientHome> {
  const [prefs, answered, t] = await Promise.all([
    d.select().from(clientLoginPrefs).where(eq(clientLoginPrefs.userId, user.userId)).get(),
    d.select({ quarter: clientSatisfaction.quarter }).from(clientSatisfaction).where(and(eq(clientSatisfaction.orgId, orgId), eq(clientSatisfaction.userId, user.userId))),
    getTunables(d, orgId),
  ]);
  return {
    welcomed: !!prefs?.welcomedAt,
    monthlyEmail: prefs?.monthlyEmail ?? true,
    satisfactionDue: satisfactionDue({ welcomedOn: prefs?.welcomedAt?.slice(0, 10) ?? null, answeredQuarters: answered.map((a) => a.quarter), today, firstAskDays: t["client.satisfactionFirstAskDays"] }),
  };
}

export async function setClientPrefs(d: DB, orgId: string, userId: string, set: { welcomed?: boolean; monthlyEmail?: boolean }): Promise<void> {
  const values = { ...(set.welcomed ? { welcomedAt: nowIso() } : {}), ...(set.monthlyEmail === undefined ? {} : { monthlyEmail: set.monthlyEmail }) };
  // The welcome is stamped once; later visits only change the email choice.
  const existing = await d.select({ welcomedAt: clientLoginPrefs.welcomedAt }).from(clientLoginPrefs).where(eq(clientLoginPrefs.userId, userId)).get();
  if (!existing) await d.insert(clientLoginPrefs).values({ userId, orgId, monthlyEmail: true, ...values });
  else if (Object.keys(values).length) await d.update(clientLoginPrefs).set(existing.welcomedAt ? { ...values, welcomedAt: existing.welcomedAt } : values).where(eq(clientLoginPrefs.userId, userId));
}

// ---------------------------------------------------------------------------
// CLI6 Client satisfaction.

export async function answerSatisfaction(env: Bindings, orgId: string, user: { userId: string; clientId: string }, input: SatisfactionInput, today: string): Promise<void> {
  const d = db(env.DB);
  const quarter = quarterOf(today);
  const done = await d.select({ id: clientSatisfaction.id }).from(clientSatisfaction).where(and(eq(clientSatisfaction.userId, user.userId), eq(clientSatisfaction.quarter, quarter))).get();
  if (done) return;
  await d.insert(clientSatisfaction).values({ id: newId("csa"), orgId, clientId: user.clientId, userId: user.userId, quarter, score: input.score, comment: input.score === null ? null : (input.comment ?? null) });
  // A low score (Settings > Clients, default 3 or lower), or any comment, is worth a look the same day.
  const alertAt = (await getTunables(d, orgId))["client.satisfactionAlertAt"];
  if (input.score !== null && (input.score <= alertAt || input.comment)) {
    const client = await d.select({ name: clients.name }).from(clients).where(eq(clients.id, user.clientId)).get();
    await notify(env, {
      orgId,
      to: { userIds: await accountManagersOf(d, orgId, user.clientId) },
      kind: "client_followup",
      title: `${client?.name ?? "A client"} rated scribe support ${input.score} out of 5`,
      body: input.comment ?? "No comment.",
      link: `/clients/${user.clientId}#voice`,
      dedupeKey: `client-satisfaction:${user.userId}:${quarter}`,
    });
  }
}

export async function satisfactionSummary(d: DB, orgId: string, clientId: string, today: string): Promise<SatisfactionSummary> {
  const rows = await d
    .select({ quarter: clientSatisfaction.quarter, score: clientSatisfaction.score, comment: clientSatisfaction.comment, by: users.name, on: clientSatisfaction.createdAt })
    .from(clientSatisfaction)
    .leftJoin(users, eq(users.id, clientSatisfaction.userId))
    .where(and(eq(clientSatisfaction.orgId, orgId), eq(clientSatisfaction.clientId, clientId)))
    .orderBy(desc(clientSatisfaction.createdAt))
    .limit(200);
  const since = `${addDays(today, -SATISFACTION_WINDOW_DAYS)}T00:00:00.000Z`;
  const recentWindow = rows.filter((r) => r.on >= since);
  const quarters = [...new Set(rows.map((r) => r.quarter))].sort().reverse().slice(0, 8);
  return {
    average: satisfactionAverage(recentWindow.map((r) => r.score)),
    answers: recentWindow.filter((r) => r.score !== null).length,
    byQuarter: quarters.map((q) => {
      const qs = rows.filter((r) => r.quarter === q);
      return { quarter: q, average: satisfactionAverage(qs.map((r) => r.score)), answers: qs.filter((r) => r.score !== null).length, skipped: qs.filter((r) => r.score === null).length };
    }),
    recent: rows.filter((r) => r.score !== null).slice(0, 20).map((r) => ({ quarter: r.quarter, score: r.score, comment: r.comment, by: r.by, on: r.on.slice(0, 10) })),
  };
}

// ---------------------------------------------------------------------------
// CLI3 Ask for coverage.

export async function addCoverageAsk(env: Bindings, orgId: string, clientId: string, input: CoverageAskInput, byUserId: string, today: string): Promise<string> {
  const d = db(env.DB);
  const reach = await clientReach(d, orgId, clientId);
  if (!reach) throw new InputError("unknown_client", "This client no longer exists.");
  const picks = await clientPickLists(d, orgId, reach);
  const provider = input.kind === "extra_day" ? picks.providers.find((p) => p.id === input.providerId) : null;
  if (input.kind === "extra_day" && !provider) throw new InputError("unknown_provider", "Pick one of your providers.");
  if (input.siteId && !picks.sites.some((s) => s.id === input.siteId)) throw new InputError("unknown_site", "Pick one of your locations.");
  const site = input.siteId ? picks.sites.find((s) => s.id === input.siteId)!.name : null;

  const id = newId("cca");
  const when = input.toDate && input.toDate !== input.fromDate ? `${input.fromDate} to ${input.toDate}` : input.fromDate;
  const what = input.kind === "new_provider" ? `${input.providerName}${input.specialty ? ` (${input.specialty})` : ""}` : provider!.name;
  const pipelineId =
    input.kind === "new_provider"
      ? await addPipeline(d, orgId, clientId, { providerName: input.providerName!, specialty: input.specialty ?? null, siteId: input.siteId ?? null, wantedFrom: input.fromDate, notes: input.notes ?? null }, byUserId, today, "client")
      : null;
  const owners = await accountManagersOf(d, orgId, clientId);
  const taskId = newId("tsk");
  await d.insert(tasks).values({
    id: taskId,
    orgId,
    title: `${reach.client.name} asks for ${input.kind === "new_provider" ? `a scribe for new provider ${what}` : `an extra clinic day with ${what}`}`.slice(0, 200),
    details: [`${COVERAGE_ASK_KIND_LABELS[input.kind]}, from ${when}${site ? ` at ${site}` : ""}.`, input.notes ? `Their notes: ${input.notes}` : null, `Answer them on the client page: /clients/${clientId}#asks`]
      .filter(Boolean)
      .join("\n"),
    dueDate: addDays(today, (await getTunables(d, orgId))["client.requestDueDays"]),
    assignedTo: owners[0] ?? null,
    providerId: provider?.id ?? null,
    source: "manual",
    createdBy: byUserId,
  });
  await d.insert(clientCoverageAsks).values({
    id,
    orgId,
    clientId,
    kind: input.kind,
    providerId: provider?.id ?? null,
    providerName: input.kind === "new_provider" ? input.providerName! : null,
    specialty: input.specialty ?? null,
    siteId: input.siteId ?? null,
    fromDate: input.fromDate,
    toDate: input.toDate ?? null,
    notes: input.notes ?? null,
    pipelineId,
    taskId,
    createdBy: byUserId,
  });
  await notify(env, {
    orgId,
    to: { userIds: owners },
    kind: "client_followup",
    title: `${reach.client.name} asked for coverage`,
    body: `${COVERAGE_ASK_KIND_LABELS[input.kind]}: ${what}, from ${when}.`,
    link: `/clients/${clientId}#asks`,
    dedupeKey: `client-ask:${id}`,
  });
  return id;
}

export async function listCoverageAsks(d: DB, orgId: string, clientId: string, forManager: boolean): Promise<CoverageAskView[]> {
  const rows = await d
    .select({ a: clientCoverageAsks, providerName: providers.name, siteName: sites.name, stage: clientPipeline.stage, by: users.name })
    .from(clientCoverageAsks)
    .leftJoin(providers, eq(providers.id, clientCoverageAsks.providerId))
    .leftJoin(sites, eq(sites.id, clientCoverageAsks.siteId))
    .leftJoin(clientPipeline, eq(clientPipeline.id, clientCoverageAsks.pipelineId))
    .leftJoin(users, eq(users.id, clientCoverageAsks.createdBy))
    .where(and(eq(clientCoverageAsks.orgId, orgId), eq(clientCoverageAsks.clientId, clientId)))
    .orderBy(desc(clientCoverageAsks.createdAt))
    .limit(100);
  return rows.map(({ a, providerName, siteName, stage, by }) => ({
    id: a.id,
    kind: a.kind,
    what: a.kind === "new_provider" ? `${a.providerName ?? "New provider"}${a.specialty ? ` (${a.specialty})` : ""}` : (providerName ?? "A provider"),
    site: siteName ?? null,
    fromDate: a.fromDate,
    toDate: a.toDate,
    notes: a.notes,
    status: !a.statusByHand && stage ? askStatusFromStage(stage) : a.status,
    statusNote: a.statusNote,
    pipelineStage: stage ? PIPELINE_STAGE_LABELS[stage as PipelineStage] : null,
    askedOn: a.createdAt.slice(0, 10),
    askedBy: by ?? null,
    ...(forManager ? { taskId: a.taskId } : {}),
  }));
}

export async function updateCoverageAsk(d: DB, orgId: string, clientId: string, askId: string, input: CoverageAskUpdate): Promise<boolean> {
  const set = {
    ...(input.status ? { status: input.status, statusByHand: true } : {}),
    ...(input.statusNote === undefined ? {} : { statusNote: input.statusNote ?? null }),
  };
  if (!Object.keys(set).length) return true;
  const res = await d
    .update(clientCoverageAsks)
    .set(set)
    .where(and(eq(clientCoverageAsks.id, askId), eq(clientCoverageAsks.orgId, orgId), eq(clientCoverageAsks.clientId, clientId)))
    .returning({ id: clientCoverageAsks.id });
  return res.length > 0;
}

// ---------------------------------------------------------------------------
// CLI2 Monthly client email.

/** Logins at this Client, and whether each gets the monthly email. */
export async function monthlyRecipients(d: DB, orgId: string, clientId: string) {
  const rows = await d
    .select({ id: users.id, name: users.name, email: users.email, on: clientLoginPrefs.monthlyEmail })
    .from(users)
    .leftJoin(clientLoginPrefs, eq(clientLoginPrefs.userId, users.id))
    .where(and(eq(users.orgId, orgId), eq(users.clientId, clientId), eq(users.role, "client"), isNull(users.removedAt)))
    .orderBy(asc(users.name));
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, on: r.on ?? true }));
}

export async function monthlyFacts(d: DB, orgId: string, clientId: string, month: string, now = new Date()): Promise<MonthlyEmailFacts | null> {
  const dash = await loadClientDashboard(d, orgId, clientId, { preset: "month", month }, now);
  if (!dash) return null;
  const [resolved, open, live] = await Promise.all([
    d
      .select({ resolvedOn: clientConcerns.resolvedOn })
      .from(clientConcerns)
      .where(and(eq(clientConcerns.orgId, orgId), eq(clientConcerns.clientId, clientId), eq(clientConcerns.source, "client"), eq(clientConcerns.status, "resolved"))),
    d
      .select({ id: clientConcerns.id })
      .from(clientConcerns)
      .where(and(eq(clientConcerns.orgId, orgId), eq(clientConcerns.clientId, clientId), eq(clientConcerns.source, "client"), ne(clientConcerns.status, "resolved"))),
    d.select({ stageDates: clientPipeline.stageDates }).from(clientPipeline).where(and(eq(clientPipeline.orgId, orgId), eq(clientPipeline.clientId, clientId), eq(clientPipeline.stage, "live"))),
  ]);
  const t = dash.totals;
  return {
    client: dash.client.name,
    month,
    monthLabel: monthLabel(month),
    hours: t.hours,
    previousHours: dash.previous.hours,
    covered: t.covered,
    requested: t.requested,
    coverage: t.coverage,
    fillRate: t.fillRate,
    onTimeRate: t.onTimeRate,
    providers: t.providers,
    topProviders: dash.byProvider.slice(0, 3).map((p) => ({ name: p.name, hours: p.hours })),
    concernsResolved: resolved.filter((r) => r.resolvedOn?.startsWith(month)).length,
    concernsOpen: open.length,
    newProvidersLive: live.filter((p) => p.stageDates.live?.startsWith(month)).length,
  };
}

/** The AI words the highlights from the computed facts (ADR 0020); on any trouble, the plain lines. */
export async function wordHighlights(ai: AiRunner | undefined, f: MonthlyEmailFacts): Promise<{ text: string; byAi: boolean }> {
  const plain = monthlyHighlights(f).join(" ");
  if (!ai || !f.requested) return { text: plain, byAi: false };
  try {
    const out = await ai.run(AI_MODEL, {
      messages: [
        {
          role: "system",
          content:
            "You write the opening paragraph (50 to 90 words) of a monthly email from a medical scribe company to a client's practice manager. " +
            "Warm, plain and factual. Use only the facts given and keep every number exactly as given; never invent numbers, names or problems. " +
            "Do not name scribes. No headings, no bullet points, no greeting or sign-off, no patient information.",
        },
        { role: "user", content: `Facts as JSON:\n${JSON.stringify(f)}\n\nPlain version:\n${plain}` },
      ],
      temperature: 0.2,
      max_tokens: 250,
    });
    const text = (out as { response?: unknown } | null)?.response;
    if (typeof text !== "string" || text.trim().length < 40) throw new Error("empty");
    // Every number the AI writes must be one we gave it.
    const allowed = new Set(JSON.stringify(f).match(/\d+(\.\d+)?/g) ?? []);
    for (const pctOf of [f.coverage, f.fillRate, f.onTimeRate]) if (pctOf !== null) allowed.add(String(Math.round(pctOf * 100)));
    for (const n of plain.match(/\d+(\.\d+)?/g) ?? []) allowed.add(n);
    const numbers = text.replace(/,(?=\d{3})/g, "").match(/\d+(\.\d+)?/g) ?? [];
    if (numbers.some((n) => !allowed.has(n))) throw new Error("made-up number");
    return { text: text.trim().slice(0, 1200), byAi: true };
  } catch {
    return { text: plain, byAi: false };
  }
}

/** Makes (or remakes, while still a draft) the email for one Client and month. */
export async function draftMonthlyEmail(env: Bindings, orgId: string, clientId: string, month: string, now = new Date()): Promise<string | null> {
  const d = db(env.DB);
  const existing = await d.select({ id: clientMonthlyEmails.id, status: clientMonthlyEmails.status }).from(clientMonthlyEmails).where(and(eq(clientMonthlyEmails.clientId, clientId), eq(clientMonthlyEmails.month, month))).get();
  if (existing?.status === "sent") return existing.id;
  const facts = await monthlyFacts(d, orgId, clientId, month, now);
  if (!facts) return null;
  const words = await wordHighlights(env.AI as unknown as AiRunner | undefined, facts);
  const { subject, body } = monthlyEmailText(facts, words.text, await companyAppUrl(env, orgId));
  if (existing) {
    await d.update(clientMonthlyEmails).set({ subject, body, byAi: words.byAi }).where(eq(clientMonthlyEmails.id, existing.id));
    return existing.id;
  }
  const id = newId("cme");
  await d.insert(clientMonthlyEmails).values({ id, orgId, clientId, month, subject, body, byAi: words.byAi }).onConflictDoNothing();
  return id;
}

export async function editMonthlyEmail(d: DB, orgId: string, clientId: string, emailId: string, input: MonthlyEmailEdit): Promise<boolean> {
  const res = await d
    .update(clientMonthlyEmails)
    .set({ subject: input.subject, body: input.body })
    .where(and(eq(clientMonthlyEmails.id, emailId), eq(clientMonthlyEmails.orgId, orgId), eq(clientMonthlyEmails.clientId, clientId), eq(clientMonthlyEmails.status, "draft")))
    .returning({ id: clientMonthlyEmails.id });
  return res.length > 0;
}

/** Sends a draft to every login at the Client who gets the monthly email. Returns how many it went to. */
export async function sendMonthlyEmail(env: Bindings, orgId: string, clientId: string, emailId: string, byUserId: string | null): Promise<{ sent: number; queued: number } | null> {
  const d = db(env.DB);
  const email = await d
    .select()
    .from(clientMonthlyEmails)
    .where(and(eq(clientMonthlyEmails.id, emailId), eq(clientMonthlyEmails.orgId, orgId), eq(clientMonthlyEmails.clientId, clientId)))
    .get();
  if (!email) return null;
  if (email.status === "sent") return { sent: email.sentTo, queued: 0 };
  const to = (await monthlyRecipients(d, orgId, clientId)).filter((r) => r.on);
  if (!to.length) throw new InputError("no_recipients", "Nobody at this client gets the monthly email. Add a client login first.");
  let sent = 0;
  let queued = 0;
  for (const r of to) {
    const res = await deliver(env, { orgId, kind: "client_monthly", to: r.email, toName: r.name, subject: email.subject, body: email.body, subjectId: clientId, dedupeKey: `client-monthly:${email.id}:${r.id}`, sentBy: byUserId });
    if (res.status === "sent") sent++;
    else if (res.status === "needs_manual") queued++;
  }
  await d.update(clientMonthlyEmails).set({ status: "sent", sentAt: nowIso(), sentBy: byUserId, sentTo: sent + queued }).where(eq(clientMonthlyEmails.id, email.id));
  return { sent, queued };
}

export async function clientToolsDetail(d: DB, orgId: string, clientId: string): Promise<ClientToolsDetail> {
  const [client, recipients, emails] = await Promise.all([
    d.select({ auto: clients.monthlyEmailAuto }).from(clients).where(and(eq(clients.id, clientId), eq(clients.orgId, orgId))).get(),
    monthlyRecipients(d, orgId, clientId),
    d
      .select({ e: clientMonthlyEmails, by: users.name })
      .from(clientMonthlyEmails)
      .leftJoin(users, eq(users.id, clientMonthlyEmails.sentBy))
      .where(and(eq(clientMonthlyEmails.orgId, orgId), eq(clientMonthlyEmails.clientId, clientId)))
      .orderBy(desc(clientMonthlyEmails.month))
      .limit(12),
  ]);
  return {
    autoSend: client?.auto ?? false,
    recipients: recipients.map(({ name, email, on }) => ({ name, email, on })),
    emails: emails.map(({ e, by }): MonthlyEmailView => ({
      id: e.id,
      clientId: e.clientId,
      month: e.month,
      monthLabel: monthLabel(e.month),
      subject: e.subject,
      body: e.body,
      status: e.status,
      byAi: e.byAi,
      createdAt: e.createdAt,
      sentAt: e.sentAt,
      sentBy: by ?? (e.status === "sent" && !e.sentBy ? "Sent automatically" : null),
      sentTo: e.sentTo,
    })),
  };
}

/**
 * Daily (07:00 trigger): on the 2nd, a draft for last month per Client with a login. Clients set to
 * "send without review" get it sent; for the rest the account manager is told it's ready.
 * Light: a few Clients per org, each one dashboard read.
 */
export async function runClientMonthlyEmails(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let made = 0;
  for (const { id: orgId } of await orgRowsForRun(env, "client-monthly-emails")) {
    const today = dateIn(now, await orgZone(d, orgId));
    const month = previousMonth(today);
    // The day comes from Settings > Clients (default the 2nd).
    if (Number(today.slice(8, 10)) !== (await getTunables(d, orgId))["client.monthlyEmailDay"]) continue;
    const withLogins = await d
      .selectDistinct({ id: clients.id, name: clients.name, auto: clients.monthlyEmailAuto })
      .from(clients)
      .innerJoin(users, and(eq(users.clientId, clients.id), eq(users.role, "client"), isNull(users.removedAt)))
      // "Our own" locations get no client emails (docs/adr/0070).
      .where(and(eq(clients.orgId, orgId), eq(clients.internal, false)));
    const done = new Set(
      (withLogins.length ? await d.select({ clientId: clientMonthlyEmails.clientId }).from(clientMonthlyEmails).where(and(eq(clientMonthlyEmails.orgId, orgId), eq(clientMonthlyEmails.month, month), inArray(clientMonthlyEmails.clientId, withLogins.map((c) => c.id).slice(0, 90)))) : []).map((r) => r.clientId),
    );
    for (const c of withLogins.filter((x) => !done.has(x.id)).slice(0, 20)) {
      const id = await draftMonthlyEmail(env, orgId, c.id, month, now);
      if (!id) continue;
      made++;
      if (c.auto) {
        await sendMonthlyEmail(env, orgId, c.id, id, null).catch(() => null);
        continue;
      }
      await notify(env, {
        orgId,
        to: { userIds: await accountManagersOf(d, orgId, c.id) },
        kind: "client_followup",
        title: `${c.name}'s ${monthLabel(month)} email is ready to send`,
        body: "Read it, change anything you like, and send it to their logins in one tap.",
        link: `/clients/${c.id}#email`,
        dedupeKey: `client-monthly-draft:${c.id}:${month}`,
      });
    }
  }
  return made;
}
