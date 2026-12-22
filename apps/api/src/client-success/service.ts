/**
 * Client concerns (SAM3), meeting log (SAM4), new provider pipeline (SAM5), contract and review
 * dates (SAM6) and the daily reminders, docs/adr/0045. Every query filters on org_id; routes
 * check the Client is in the person's client scope before calling in here.
 */
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  MANAGER_ROLES,
  concernDays,
  concernOverdue,
  dateReminderDue,
  pipelineSlow,
  type ClientConcernInput,
  type ClientConcernView,
  type ClientDatesInput,
  type ConcernInput,
  type ConcernUpdate,
  type ConcernView,
  type MeetingInput,
  type MeetingView,
  type PipelineInput,
  type PipelineStage,
  type PipelineUpdate,
  type PipelineView,
} from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { addDays, daysBetween, dateIn } from "../assistant/util";
import { notify } from "../notifications/notify";
import { managerClientScopes, loadWall } from "../clients/wall";
import { getTunables } from "../tunables/service";
import { orgZone } from "../org-zone";
import { orgRowsForRun } from "../ops/org-batch";

const { clients, clientConcerns, clientMeetings, clientPipeline, providers, sites, divisions, users, tasks } = schema;

// ---------------------------------------------------------------------------
// Who: the managers who can own a client's concerns, and "the account manager" for a client.

/** Managers who look after this Client (their client scope includes it). */
export async function clientManagers(d: DB, orgId: string, clientId: string): Promise<{ id: string; name: string; role: string }[]> {
  const people = await d
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(and(eq(users.orgId, orgId), inArray(users.role, [...MANAGER_ROLES]), isNull(users.removedAt)))
    .orderBy(asc(users.name));
  const scopes = await managerClientScopes(d, await loadWall(d, orgId), people, "client");
  return people.filter((p) => {
    const s = scopes.get(p.id);
    return s === "all" || !!s?.includes(clientId);
  });
}

/** Who gets a Client's follow-ups: the Senior Account Managers, else Senior Chief Scribes who look after it. */
export async function accountManagersOf(d: DB, orgId: string, clientId: string): Promise<string[]> {
  const ms = await clientManagers(d, orgId, clientId);
  const sams = ms.filter((m) => m.role === "account_manager");
  return (sams.length ? sams : ms.filter((m) => m.role === "senior_chief")).map((m) => m.id);
}

async function ownerIsAllowed(d: DB, orgId: string, clientId: string, ownerId: string): Promise<boolean> {
  return (await clientManagers(d, orgId, clientId)).some((m) => m.id === ownerId);
}

async function providerInOrg(d: DB, orgId: string, providerId: string): Promise<boolean> {
  return !!(await d.select({ id: providers.id }).from(providers).where(and(eq(providers.id, providerId), eq(providers.orgId, orgId))).get());
}

export class InputError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// SAM3 Client concerns.

export async function listConcerns(d: DB, orgId: string, clientId: string, today: string, opts: { openOnly?: boolean } = {}): Promise<ConcernView[]> {
  const rows = await d
    .select({ c: clientConcerns, providerName: providers.name, ownerName: users.name })
    .from(clientConcerns)
    .leftJoin(providers, eq(providers.id, clientConcerns.providerId))
    .leftJoin(users, eq(users.id, clientConcerns.ownerId))
    .where(and(eq(clientConcerns.orgId, orgId), eq(clientConcerns.clientId, clientId), opts.openOnly ? ne(clientConcerns.status, "resolved") : undefined))
    .orderBy(desc(clientConcerns.raisedOn), desc(clientConcerns.createdAt));
  const views = rows.map(({ c, providerName, ownerName }) => ({
    id: c.id,
    clientId: c.clientId,
    title: c.title,
    details: c.details,
    raisedOn: c.raisedOn,
    provider: c.providerId && providerName ? { id: c.providerId, name: providerName } : null,
    owner: c.ownerId && ownerName ? { id: c.ownerId, name: ownerName } : null,
    dueOn: c.dueOn,
    status: c.status,
    resolution: c.resolution,
    sharedResolution: c.sharedResolution,
    resolvedOn: c.resolvedOn,
    days: concernDays(c, today),
    overdue: concernOverdue(c, today),
    source: c.source,
  }));
  // Open first (overdue at the top), resolved after.
  const rank = (v: ConcernView) => (v.status === "resolved" ? 2 : v.overdue ? 0 : 1);
  return views.sort((a, b) => rank(a) - rank(b));
}

export async function addConcern(d: DB, orgId: string, clientId: string, input: ConcernInput, byUserId: string, today: string): Promise<string> {
  const ownerId = input.ownerId ?? byUserId;
  if (!(await ownerIsAllowed(d, orgId, clientId, ownerId))) throw new InputError("bad_owner", "Pick someone who looks after this client.");
  if (input.providerId && !(await providerInOrg(d, orgId, input.providerId))) throw new InputError("unknown_provider", "That provider no longer exists.");
  const id = newId("ccn");
  await d.insert(clientConcerns).values({
    id,
    orgId,
    clientId,
    title: input.title,
    details: input.details ?? null,
    raisedOn: input.raisedOn,
    providerId: input.providerId ?? null,
    ownerId,
    dueOn: input.dueOn ?? addDays(today, (await getTunables(d, orgId))["client.concernDueDays"]),
    source: "manager",
    createdBy: byUserId,
  });
  return id;
}

/**
 * A client login raises a concern (CLI4, workstream 5): it goes to the Client's account manager,
 * due in a week, and they're told. Returns the new concern's id.
 */
export async function raiseClientConcern(env: Bindings, orgId: string, clientId: string, input: ClientConcernInput, byUserId: string, todayIn?: string): Promise<string> {
  const today = todayIn ?? dateIn(new Date(), await orgZone(db(env.DB), orgId));
  const d = db(env.DB);
  if (input.providerId && !(await providerInOrg(d, orgId, input.providerId))) throw new InputError("unknown_provider", "That provider no longer exists.");
  const owners = await accountManagersOf(d, orgId, clientId);
  const id = newId("ccn");
  await d.insert(clientConcerns).values({
    id,
    orgId,
    clientId,
    title: input.title,
    details: input.details ?? null,
    raisedOn: input.raisedOn,
    providerId: input.providerId ?? null,
    ownerId: owners[0] ?? null,
    dueOn: addDays(today, (await getTunables(d, orgId))["client.concernDueDays"]),
    source: "client",
    createdBy: byUserId,
  });
  const client = await d.select({ name: clients.name }).from(clients).where(eq(clients.id, clientId)).get();
  await notify(env, {
    orgId,
    to: { userIds: owners },
    kind: "client_followup",
    title: `${client?.name ?? "A client"} raised a concern`,
    body: input.title,
    link: `/clients/${clientId}#concerns`,
    dedupeKey: `client-concern-new:${id}`,
  });
  return id;
}

/** What a client login sees of its Client's concerns: title, status and the shared resolution. */
export async function clientConcernsForClient(d: DB, orgId: string, clientId: string): Promise<ClientConcernView[]> {
  return d
    .select({ id: clientConcerns.id, title: clientConcerns.title, raisedOn: clientConcerns.raisedOn, status: clientConcerns.status, sharedResolution: clientConcerns.sharedResolution })
    .from(clientConcerns)
    .where(and(eq(clientConcerns.orgId, orgId), eq(clientConcerns.clientId, clientId), eq(clientConcerns.source, "client")))
    .orderBy(desc(clientConcerns.raisedOn));
}

export async function updateConcern(d: DB, orgId: string, clientId: string, concernId: string, input: ConcernUpdate, today: string): Promise<boolean> {
  const row = await d.select().from(clientConcerns).where(and(eq(clientConcerns.id, concernId), eq(clientConcerns.orgId, orgId), eq(clientConcerns.clientId, clientId))).get();
  if (!row) return false;
  if (input.ownerId && !(await ownerIsAllowed(d, orgId, clientId, input.ownerId))) throw new InputError("bad_owner", "Pick someone who looks after this client.");
  if (input.providerId && !(await providerInOrg(d, orgId, input.providerId))) throw new InputError("unknown_provider", "That provider no longer exists.");
  const status = input.status ?? row.status;
  await d
    .update(clientConcerns)
    .set({
      ...(input.title !== undefined && { title: input.title }),
      ...(input.details !== undefined && { details: input.details ?? null }),
      ...(input.providerId !== undefined && { providerId: input.providerId ?? null }),
      ...(input.ownerId !== undefined && { ownerId: input.ownerId ?? null }),
      ...(input.dueOn !== undefined && { dueOn: input.dueOn ?? null }),
      ...(input.resolution !== undefined && { resolution: input.resolution ?? null }),
      ...(input.sharedResolution !== undefined && { sharedResolution: input.sharedResolution ?? null }),
      status,
      resolvedOn: status === "resolved" ? (row.resolvedOn ?? today) : null,
    })
    .where(eq(clientConcerns.id, concernId));
  return true;
}

export async function deleteConcern(d: DB, orgId: string, clientId: string, concernId: string): Promise<boolean> {
  const res = await d.delete(clientConcerns).where(and(eq(clientConcerns.id, concernId), eq(clientConcerns.orgId, orgId), eq(clientConcerns.clientId, clientId))).returning({ id: clientConcerns.id });
  return res.length > 0;
}

// ---------------------------------------------------------------------------
// SAM4 Client meeting log.

export async function listMeetings(d: DB, orgId: string, clientId: string): Promise<MeetingView[]> {
  const rows = await d
    .select({ m: clientMeetings, by: users.name, taskStatus: tasks.status })
    .from(clientMeetings)
    .leftJoin(users, eq(users.id, clientMeetings.createdBy))
    .leftJoin(tasks, eq(tasks.id, clientMeetings.taskId))
    .where(and(eq(clientMeetings.orgId, orgId), eq(clientMeetings.clientId, clientId)))
    .orderBy(desc(clientMeetings.metOn), desc(clientMeetings.createdAt))
    .limit(100);
  return rows.map(({ m, by, taskStatus }) => ({
    id: m.id,
    metOn: m.metOn,
    kind: m.kind,
    attendees: m.attendees,
    notes: m.notes,
    followUpOn: m.followUpOn,
    followUp: m.followUp,
    taskId: m.taskId,
    taskDone: taskStatus === "done",
    by,
  }));
}

/**
 * Logs a meeting. A follow-up date adds a Task due that day, given to the person who logged it
 * when they're a Senior Account Manager, else to the Client's account manager.
 */
export async function addMeeting(d: DB, orgId: string, clientId: string, clientName: string, input: MeetingInput, by: { userId: string; role: string }): Promise<{ id: string; taskId: string | null }> {
  const id = newId("cmt");
  let taskId: string | null = null;
  if (input.followUpOn) {
    const sams = by.role === "account_manager" ? [by.userId] : await accountManagersOf(d, orgId, clientId);
    const assignee = sams[0] ?? by.userId;
    taskId = newId("tsk");
    await d.insert(tasks).values({
      id: taskId,
      orgId,
      title: `Follow up with ${clientName}${input.followUp ? `: ${input.followUp}` : ""}`.slice(0, 200),
      details: `From the ${input.metOn} ${input.kind} notes on the client page.`,
      dueDate: input.followUpOn,
      assignedTo: assignee,
      assignedBy: assignee === by.userId ? null : by.userId,
      source: "manual",
      createdBy: by.userId,
    });
  }
  await d.insert(clientMeetings).values({
    id,
    orgId,
    clientId,
    metOn: input.metOn,
    kind: input.kind,
    attendees: input.attendees ?? null,
    notes: input.notes,
    followUpOn: input.followUpOn ?? null,
    followUp: input.followUp ?? null,
    taskId,
    createdBy: by.userId,
  });
  return { id, taskId };
}

export async function deleteMeeting(d: DB, orgId: string, clientId: string, meetingId: string): Promise<boolean> {
  const res = await d.delete(clientMeetings).where(and(eq(clientMeetings.id, meetingId), eq(clientMeetings.orgId, orgId), eq(clientMeetings.clientId, clientId))).returning({ id: clientMeetings.id });
  return res.length > 0;
}

// ---------------------------------------------------------------------------
// SAM5 New provider pipeline.

export async function listPipeline(d: DB, orgId: string, clientId: string, today: string): Promise<PipelineView[]> {
  const rows = await d
    .select({ p: clientPipeline, siteName: sites.name, divisionName: divisions.name, providerName: providers.name })
    .from(clientPipeline)
    .leftJoin(sites, eq(sites.id, clientPipeline.siteId))
    .leftJoin(divisions, eq(divisions.id, clientPipeline.divisionId))
    .leftJoin(providers, eq(providers.id, clientPipeline.providerId))
    .where(and(eq(clientPipeline.orgId, orgId), eq(clientPipeline.clientId, clientId)))
    .orderBy(desc(clientPipeline.createdAt));
  const order: Record<PipelineStage, number> = { requested: 0, hiring: 1, training: 2, live: 3, cancelled: 4 };
  return rows
    .map(({ p, siteName, divisionName, providerName }) => {
      const daysInStage = Math.max(0, daysBetween(p.stageOn, today));
      return {
        id: p.id,
        clientId: p.clientId,
        providerName: p.providerName,
        specialty: p.specialty,
        site: p.siteId && siteName ? { id: p.siteId, name: siteName } : null,
        division: p.divisionId && divisionName ? { id: p.divisionId, name: divisionName } : null,
        wantedFrom: p.wantedFrom,
        notes: p.notes,
        stage: p.stage,
        stageDates: p.stageDates,
        daysInStage,
        slow: pipelineSlow(p.stage, daysInStage),
        provider: p.providerId && providerName ? { id: p.providerId, name: providerName } : null,
        source: p.source,
      };
    })
    .sort((a, b) => order[a.stage] - order[b.stage] || b.daysInStage - a.daysInStage);
}

async function checkPlace(d: DB, orgId: string, input: Pick<PipelineInput, "siteId" | "divisionId">) {
  if (input.siteId && !(await d.select({ id: sites.id }).from(sites).where(and(eq(sites.id, input.siteId), eq(sites.orgId, orgId))).get())) throw new InputError("unknown_site", "That site no longer exists.");
  if (input.divisionId && !(await d.select({ id: divisions.id }).from(divisions).where(and(eq(divisions.id, input.divisionId), eq(divisions.orgId, orgId))).get())) throw new InputError("unknown_division", "That division no longer exists.");
}

/**
 * Adds a provider to a Client's pipeline at "requested". Also used by a client's "Ask for
 * coverage" (CLI3, workstream 5) with source "client".
 */
export async function addPipeline(d: DB, orgId: string, clientId: string, input: PipelineInput, by: string | null, today: string, source: "manager" | "client" = "manager"): Promise<string> {
  await checkPlace(d, orgId, input);
  const id = newId("cpl");
  await d.insert(clientPipeline).values({
    id,
    orgId,
    clientId,
    providerName: input.providerName,
    specialty: input.specialty ?? null,
    siteId: input.siteId ?? null,
    divisionId: input.divisionId ?? null,
    wantedFrom: input.wantedFrom ?? null,
    notes: input.notes ?? null,
    stage: "requested",
    stageDates: { requested: today },
    stageOn: today,
    source,
    createdBy: by,
  });
  return id;
}

export async function updatePipeline(d: DB, orgId: string, clientId: string, entryId: string, input: PipelineUpdate, today: string): Promise<boolean> {
  const row = await d.select().from(clientPipeline).where(and(eq(clientPipeline.id, entryId), eq(clientPipeline.orgId, orgId), eq(clientPipeline.clientId, clientId))).get();
  if (!row) return false;
  await checkPlace(d, orgId, input);
  if (input.providerId && !(await providerInOrg(d, orgId, input.providerId))) throw new InputError("unknown_provider", "That provider no longer exists.");
  const stage = input.stage ?? row.stage;
  if (stage === "live" && !(input.providerId ?? row.providerId)) throw new InputError("needs_provider", "Pick the provider in Roster to mark this live.");
  const moved = stage !== row.stage;
  await d
    .update(clientPipeline)
    .set({
      ...(input.providerName !== undefined && { providerName: input.providerName }),
      ...(input.specialty !== undefined && { specialty: input.specialty ?? null }),
      ...(input.siteId !== undefined && { siteId: input.siteId ?? null }),
      ...(input.divisionId !== undefined && { divisionId: input.divisionId ?? null }),
      ...(input.wantedFrom !== undefined && { wantedFrom: input.wantedFrom ?? null }),
      ...(input.notes !== undefined && { notes: input.notes ?? null }),
      ...(input.providerId !== undefined && { providerId: input.providerId ?? null }),
      stage,
      ...(moved && { stageOn: today, stageDates: { ...row.stageDates, [stage]: today } }),
    })
    .where(eq(clientPipeline.id, entryId));
  return true;
}

export async function deletePipeline(d: DB, orgId: string, clientId: string, entryId: string): Promise<boolean> {
  const res = await d.delete(clientPipeline).where(and(eq(clientPipeline.id, entryId), eq(clientPipeline.orgId, orgId), eq(clientPipeline.clientId, clientId))).returning({ id: clientPipeline.id });
  return res.length > 0;
}

// ---------------------------------------------------------------------------
// SAM6 Contract and review dates.

export async function setClientDates(d: DB, orgId: string, clientId: string, input: ClientDatesInput): Promise<boolean> {
  const res = await d.update(clients).set({ renewalOn: input.renewalOn, nextReviewOn: input.nextReviewOn }).where(and(eq(clients.id, clientId), eq(clients.orgId, orgId))).returning({ id: clients.id });
  return res.length > 0;
}

// ---------------------------------------------------------------------------
// Daily job (07:00 trigger): overdue concerns and date reminders. Light: two reads per org.

export async function runClientSuccessDaily(env: Bindings, now = new Date()): Promise<void> {
  const d = db(env.DB);
  for (const { id: orgId } of await orgRowsForRun(env, "client-success")) {
    const today = dateIn(now, await orgZone(d, orgId));
    const t = await getTunables(d, orgId);
    // Overdue concerns: tell the owner the day it goes overdue, then once a week.
    const overdue = await d
      .select({ id: clientConcerns.id, clientId: clientConcerns.clientId, title: clientConcerns.title, ownerId: clientConcerns.ownerId, dueOn: clientConcerns.dueOn, clientName: clients.name })
      .from(clientConcerns)
      .innerJoin(clients, eq(clients.id, clientConcerns.clientId))
      .where(and(eq(clientConcerns.orgId, orgId), ne(clientConcerns.status, "resolved"), sql`${clientConcerns.dueOn} < ${today}`))
      .limit(40);
    for (const c of overdue) {
      const late = daysBetween(c.dueOn!, today);
      const owners = c.ownerId ? [c.ownerId] : await accountManagersOf(d, orgId, c.clientId);
      await notify(env, {
        orgId,
        to: { userIds: owners },
        kind: "client_followup",
        title: `${c.clientName} concern is overdue`,
        body: `${c.title} (due ${c.dueOn}).`,
        link: `/clients/${c.clientId}#concerns`,
        dedupeKey: `client-concern-overdue:${c.id}:w${Math.floor((late - 1) / 7)}`,
      });
    }

    // Contract renewal and business review dates: 60 and 14 days ahead by default (Settings > Clients).
    const dated = await d
      .select({ id: clients.id, name: clients.name, renewalOn: clients.renewalOn, nextReviewOn: clients.nextReviewOn })
      .from(clients)
      .where(and(eq(clients.orgId, orgId), eq(clients.internal, false), or(sql`${clients.renewalOn} is not null`, sql`${clients.nextReviewOn} is not null`)));
    for (const c of dated) {
      for (const [what, date, label] of [
        ["renewal", c.renewalOn, "contract renewal"],
        ["review", c.nextReviewOn, "business review"],
      ] as const) {
        const step = dateReminderDue(date, today, [t["client.dateReminderFirst"], t["client.dateReminderSecond"]]);
        if (!step || !date) continue;
        await notify(env, {
          orgId,
          to: { userIds: await accountManagersOf(d, orgId, c.id) },
          kind: "client_followup",
          title: `${c.name}'s ${label} is on ${date}`,
          body: what === "review" ? "Open the client to prepare the business review pack." : "Check coverage, concerns and health before the renewal talk.",
          link: what === "review" ? `/business-review/${c.id}` : `/clients/${c.id}`,
          dedupeKey: `client-date:${c.id}:${what}:${date}:${step}`,
        });
      }
    }
  }
}
