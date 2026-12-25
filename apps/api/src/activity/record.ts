/**
 * recordActivity(): the one way to write the Activity Log. API writes are recorded by
 * activity/middleware.ts; call this directly for things no signed-in user did (the
 * system, public booking pages). Never throws: a failed log write must not fail the work.
 */
import { dateFormat } from "@scribe-ops/shared";
import { and, eq } from "drizzle-orm";
import type { ActivityEntity, ActorType } from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { emitLive } from "../live/hub";
import { orgZone } from "../org-zone";


export interface Actor {
  type: ActorType;
  userId: string | null;
  name: string;
}

export const SYSTEM: Actor = { type: "system", userId: null, name: "Roster" };
/**
 * Actor type "admin" means any manager (docs/adr/0011); the log shows their name. While a senior
 * manager acts as someone (View as), the entry is theirs, with the real person's name beside it.
 */
export const actorOf = (u: SessionUser): Actor => ({
  type: u.role === "scribe" ? "scribe" : "admin",
  userId: u.userId,
  name: u.viewAsBy ? `${u.name} (${u.viewAsBy.name} acting as them)`.slice(0, 200) : u.name,
});

export interface ActivityInput {
  orgId: string;
  actor: Actor;
  action: string;
  entityType: ActivityEntity;
  entityId?: string | null;
  summary: string;
  subject?: string | null;
  fields?: string[];
}

export async function recordActivity(env: Bindings, input: ActivityInput): Promise<void> {
  try {
    const d = db(env.DB);
    const subject = input.subject !== undefined ? input.subject : await describe(d, input.orgId, input.entityType, input.entityId ?? null);
    const id = newId("act");
    await d.insert(schema.activityLog).values({
      id,
      orgId: input.orgId,
      actorType: input.actor.type,
      actorUserId: input.actor.userId,
      actorName: input.actor.name,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      summary: input.summary,
      subject: subject?.slice(0, 300) ?? null,
      fields: input.fields ?? [],
    });
    await emitLive(env, input.orgId, { entity: "activity", id, op: "create" }).catch(() => undefined);
  } catch (err) {
    console.error("activity log write failed", err);
  }
}

const dayFmt = new Map<string, Intl.DateTimeFormat>();
/** "Mon Dec 18, 8:00 AM" in the Site's timezone. */
export function shiftWhen(startsAt: string, timeZone: string): string {
  let f = dayFmt.get(timeZone);
  if (!f) {
    f = dateFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    dayFmt.set(timeZone, f);
  }
  return f.format(new Date(startsAt));
}

async function describeShift(d: DB, orgId: string, shiftId: string): Promise<{ subject: string; who: string } | null> {
  const zone = await orgZone(d, orgId);
  const { shifts, providers, sites, scribes } = schema;
  const row = await d
    .select({ startsAt: shifts.startsAt, provider: providers.name, tz: sites.timezone, scribe: scribes.name, status: shifts.status })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
    .get();
  if (!row) return null;
  const who = row.status === "cancelled" ? "cancelled" : row.scribe ?? "open";
  return { subject: `${row.provider}, ${shiftWhen(row.startsAt, row.tz || zone)}`, who };
}

/** A one-line description of a Shift: "Dr. Lee, Mon Dec 18, 8:00 AM, Sam Rivera". */
export async function shiftLabel(d: DB, orgId: string, shiftId: string): Promise<string | null> {
  const l = await describeShift(d, orgId, shiftId);
  return l && `${l.subject}, ${l.who}`;
}

/** The same without the scribe, for messages that already say who: "Dr. Lee, Mon Dec 18, 8:00 AM". */
export async function shiftSubject(d: DB, orgId: string, shiftId: string): Promise<string | null> {
  return (await describeShift(d, orgId, shiftId))?.subject ?? null;
}

async function nameOf(d: DB, table: typeof schema.scribes | typeof schema.providers | typeof schema.sites, orgId: string, id: string) {
  const r = await d.select({ name: table.name }).from(table).where(and(eq(table.id, id), eq(table.orgId, orgId))).get();
  return r?.name ?? null;
}

/** Resolves what an entry is about to a readable line, at write time. */
async function describe(d: DB, orgId: string, type: ActivityEntity, id: string | null): Promise<string | null> {
  if (!id) return null;
  switch (type) {
    case "shift":
    case "open_shift":
      return shiftLabel(d, orgId, id);
    case "shift_request": {
      const r = await d
        .select({ shiftId: schema.shiftRequests.shiftId, scribe: schema.scribes.name })
        .from(schema.shiftRequests)
        .innerJoin(schema.scribes, eq(schema.scribes.id, schema.shiftRequests.scribeId))
        .where(and(eq(schema.shiftRequests.id, id), eq(schema.shiftRequests.orgId, orgId)))
        .get();
      return r ? `${r.scribe} for ${(await shiftLabel(d, orgId, r.shiftId)) ?? "a shift"}` : null;
    }
    case "drop_request": {
      const r = await d
        .select({ shiftId: schema.dropRequests.shiftId, scribe: schema.scribes.name })
        .from(schema.dropRequests)
        .innerJoin(schema.scribes, eq(schema.scribes.id, schema.dropRequests.scribeId))
        .where(and(eq(schema.dropRequests.id, id), eq(schema.dropRequests.orgId, orgId)))
        .get();
      return r ? `${r.scribe} off ${(await shiftLabel(d, orgId, r.shiftId)) ?? "a shift"}` : null;
    }
    case "scribe":
      return nameOf(d, schema.scribes, orgId, id);
    case "provider":
      return nameOf(d, schema.providers, orgId, id);
    case "site":
      return nameOf(d, schema.sites, orgId, id);
    case "task": {
      const r = await d.select({ title: schema.tasks.title }).from(schema.tasks).where(and(eq(schema.tasks.id, id), eq(schema.tasks.orgId, orgId))).get();
      return r?.title ?? null;
    }
    case "email_template": {
      const r = await d.select({ name: schema.emailTemplates.name }).from(schema.emailTemplates).where(and(eq(schema.emailTemplates.id, id), eq(schema.emailTemplates.orgId, orgId))).get();
      return r?.name ?? null;
    }
    case "intro_meeting": {
      const r = await d
        .select({ scribe: schema.scribes.name })
        .from(schema.introMeetings)
        .innerJoin(schema.scribes, eq(schema.scribes.id, schema.introMeetings.scribeId))
        .where(and(eq(schema.introMeetings.id, id), eq(schema.introMeetings.orgId, orgId)))
        .get();
      return r ? `Intro meeting with ${r.scribe}` : null;
    }
    case "time_off": {
      const t = schema.timeOffRequests;
      const r = await d
        .select({ scribe: schema.scribes.name, start: t.startDate, end: t.endDate })
        .from(t)
        .innerJoin(schema.scribes, eq(schema.scribes.id, t.scribeId))
        .where(and(eq(t.id, id), eq(t.orgId, orgId)))
        .get();
      return r ? `${r.scribe}: ${r.start === r.end ? r.start : `${r.start} to ${r.end}`}` : null;
    }
    default:
      return null;
  }
}
