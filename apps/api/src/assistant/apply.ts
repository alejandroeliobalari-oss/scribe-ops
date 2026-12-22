/**
 * Owned by workstream: AI assistant. Applies an approved Suggestion. Each kind writes the
 * same rows its owning module would (directory, open shifts), and is the only path by which
 * an AI-proposed change reaches the data (docs/adr/0006).
 * TODO after the parallel workstreams merge: call their service functions instead of
 * writing rows here (drop/shift requests: open-shifts module; scribe/provider edits: directory).
 */
import { and, eq, gt, inArray } from "drizzle-orm";
import type { z } from "zod";
import { pickupBlock, type DomainEvent, type LiveEntity, type SuggestionPayload, type TaskInput } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import { updateShift } from "../shifts/service";
import { syncPattern } from "../shifts/generate";
import { dateIn } from "./util";
import type { Bindings } from "../env";
import { orgZone } from "../org-zone";
import { OTHER_COMPANY_EMAIL, emailInOtherCompany } from "../company/email";

export class ApplyError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export interface Applied {
  /** Entities to broadcast to live clients. */
  changed: { entity: LiveEntity; id: string; op: "create" | "update" }[];
  /** Follow-up Task created alongside the change, if any. */
  followUpTaskId?: string;
  /** Domain events to publish (Provider Notices, Open Shift announcements), as a manual edit would. */
  events?: DomainEvent[];
}

/** The day before an ISO date. */
const dayBefore = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export async function createTask(
  env: Bindings,
  orgId: string,
  input: z.input<typeof TaskInput>,
  source: "manual" | "email" | "whatsapp" | "change_request" | "feedback",
  gmailMessageId: string | null = null,
  createdBy: string | null = null,
  /** Only the Tasks route passes this, after checking a senior role is assigning. */
  assignment: { assignedTo: string; assignedBy: string } | null = null,
): Promise<typeof schema.tasks.$inferSelect> {
  const row = {
    id: newId("tsk"),
    orgId,
    title: input.title,
    details: input.details ?? null,
    dueDate: input.dueDate ?? null,
    dueTime: input.dueDate ? input.dueTime ?? null : null,
    assignedTo: assignment?.assignedTo ?? null,
    assignedBy: assignment?.assignedBy ?? null,
    providerId: input.providerId ?? null,
    scribeId: input.scribeId ?? null,
    shiftId: input.shiftId ?? null,
    source,
    gmailMessageId,
    createdBy,
  };
  const res = await db(env.DB).insert(schema.tasks).values(row).returning();
  return res[0]!;
}

export async function applySuggestion(
  env: Bindings,
  orgId: string,
  payload: SuggestionPayload,
  gmailMessageId: string | null,
): Promise<Applied> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  switch (payload.kind) {
    case "lda_update": {
      const s = schema.scribes;
      const res = await d
        .update(s)
        .set({ lastDayAvailable: payload.lastDayAvailable, ldaConfirmedAt: nowIso() })
        .where(and(eq(s.id, payload.scribeId), eq(s.orgId, orgId)))
        .returning({ id: s.id, name: s.name });
      const scribe = res[0];
      if (!scribe) throw new ApplyError("not_found", "Scribe no longer exists");
      const applied: Applied = { changed: [{ entity: "scribe", id: scribe.id, op: "update" }] };
      // Edge case: Shifts already booked after the new LDA need a new Scribe.
      if (payload.lastDayAvailable) {
        const sh = schema.shifts;
        const after = await d
          .select({ id: sh.id })
          .from(sh)
          .where(
            and(
              eq(sh.orgId, orgId),
              eq(sh.scribeId, scribe.id),
              eq(sh.status, "assigned"),
              gt(sh.startsAt, `${payload.lastDayAvailable}T23:59:59.999Z`),
            ),
          );
        if (after.length) {
          const task = await createTask(env, orgId, {
            title: `Reassign ${after.length} shift${after.length === 1 ? "" : "s"} after ${scribe.name}'s last day (${payload.lastDayAvailable})`,
            details: "Created automatically when the new last day available was approved.",
            dueDate: payload.lastDayAvailable,
            scribeId: scribe.id,
          }, "email", gmailMessageId);
          applied.changed.push({ entity: "task", id: task.id, op: "create" });
          applied.followUpTaskId = task.id;
        }
      }
      return applied;
    }

    case "create_task": {
      const task = await createTask(env, orgId, payload.task, "email", gmailMessageId);
      await d.insert(schema.automationLog).values({ id: newId("aut"), orgId, kind: "task_from_email", subjectId: task.id });
      return { changed: [{ entity: "task", id: task.id, op: "create" }] };
    }

    case "drop_request": {
      const sh = schema.shifts;
      const shift = await d.select().from(sh).where(and(eq(sh.id, payload.shiftId), eq(sh.orgId, orgId))).get();
      if (!shift || shift.scribeId !== payload.scribeId || shift.status !== "assigned")
        throw new ApplyError("stale", "That shift is no longer assigned to this scribe");
      const id = newId("drp");
      await d.insert(schema.dropRequests).values({
        id,
        orgId,
        shiftId: payload.shiftId,
        scribeId: payload.scribeId,
        reason: payload.reason ?? null,
        isCallOut: payload.isCallOut,
      });
      return { changed: [{ entity: "drop_request", id, op: "create" }] };
    }

    case "shift_request": {
      const sh = schema.shifts;
      const shift = await d.select().from(sh).where(and(eq(sh.id, payload.shiftId), eq(sh.orgId, orgId))).get();
      if (!shift || shift.status !== "open") throw new ApplyError("stale", "That shift is no longer open");
      // Same rule as the scribe portal: Site Training doesn't matter; In Training or On Probation does.
      const scribe = await d.select().from(schema.scribes).where(and(eq(schema.scribes.id, payload.scribeId), eq(schema.scribes.orgId, orgId))).get();
      const block = scribe ? pickupBlock(scribe, dateIn(new Date(), zone)) : "inactive";
      if (block === "in_training") throw new ApplyError("in_training", "This scribe is still in training");
      if (block === "on_probation") throw new ApplyError("on_probation", "This scribe is on probation");
      const id = newId("srq");
      await d.insert(schema.shiftRequests).values({ id, orgId, shiftId: payload.shiftId, scribeId: payload.scribeId });
      return { changed: [{ entity: "shift_request", id, op: "create" }] };
    }

    case "provider_contact_update": {
      const p = schema.providers;
      const set: { email?: string; phone?: string } = {};
      if (payload.email) set.email = payload.email;
      if (payload.phone) set.phone = payload.phone;
      if (!Object.keys(set).length) throw new ApplyError("empty", "Nothing to update");
      const res = await d.update(p).set(set).where(and(eq(p.id, payload.providerId), eq(p.orgId, orgId))).returning({ id: p.id });
      if (!res[0]) throw new ApplyError("not_found", "Provider no longer exists");
      return { changed: [{ entity: "provider", id: payload.providerId, op: "update" }] };
    }

    case "preference_note": {
      // Preference Documents are files (directory module); the note becomes a Task to add it there.
      const p = await d
        .select({ name: schema.providers.name })
        .from(schema.providers)
        .where(and(eq(schema.providers.id, payload.providerId), eq(schema.providers.orgId, orgId)))
        .get();
      if (!p) throw new ApplyError("not_found", "Provider no longer exists");
      const task = await createTask(env, orgId, {
        title: `Add to ${p.name}'s preference document`,
        details: payload.note,
        providerId: payload.providerId,
      }, "email", gmailMessageId);
      return { changed: [{ entity: "task", id: task.id, op: "create" }] };
    }

    case "new_scribe": {
      const s = schema.scribes;
      const exists = await d.select({ id: s.id }).from(s).where(and(eq(s.orgId, orgId), eq(s.workEmail, payload.scribe.workEmail))).get();
      if (exists) throw new ApplyError("duplicate", "A scribe with that work email already exists");
      if (await emailInOtherCompany(d, orgId, payload.scribe.workEmail)) throw new ApplyError("duplicate", OTHER_COMPANY_EMAIL);
      const id = newId("scr");
      await d.insert(s).values({
        id,
        orgId,
        name: payload.scribe.name,
        workEmail: payload.scribe.workEmail,
        personalEmail: payload.scribe.personalEmail ?? null,
        phone: payload.scribe.phone ?? null,
        startDate: payload.scribe.startDate ?? null,
      });
      return { changed: [{ entity: "scribe", id, op: "create" }] };
    }

    case "reassign_shifts": {
      if (payload.toScribeId) {
        const s = schema.scribes;
        const to = await d.select({ active: s.active }).from(s).where(and(eq(s.id, payload.toScribeId), eq(s.orgId, orgId))).get();
        if (!to?.active) throw new ApplyError("not_found", "That scribe is no longer active");
      }
      const sh = schema.shifts;
      const rows = await d.select().from(sh).where(and(eq(sh.orgId, orgId), inArray(sh.id, payload.shiftIds)));
      const live = rows.filter((r) => r.status !== "cancelled" && r.startsAt > nowIso());
      if (!live.length) throw new ApplyError("stale", "Those shifts have passed, been cancelled or deleted");
      const applied: Applied = { changed: [], events: [] };
      for (const r of live) {
        if (r.scribeId === payload.toScribeId) continue;
        const res = await updateShift(d, orgId, r.id, { scribeId: payload.toScribeId });
        if (!res) continue;
        applied.changed.push({ entity: "shift", id: r.id, op: "update" });
        applied.events!.push(...res.events);
      }
      return applied;
    }

    case "schedule_change": {
      const pr = await d.select({ id: schema.providers.id }).from(schema.providers).where(and(eq(schema.providers.id, payload.providerId), eq(schema.providers.orgId, orgId))).get();
      const site = await d.select({ id: schema.sites.id }).from(schema.sites).where(and(eq(schema.sites.id, payload.siteId), eq(schema.sites.orgId, orgId))).get();
      if (!pr || !site) throw new ApplyError("not_found", "That provider or site no longer exists");
      if (payload.startTime === payload.endTime) throw new ApplyError("invalid", "Start and end time can't be the same");
      const wp = schema.weeklyPatterns;
      const applied: Applied = { changed: [], events: [] };
      let scribeId: string | null = null;
      if (payload.replacesPatternId) {
        const before = await d.select().from(wp).where(and(eq(wp.id, payload.replacesPatternId), eq(wp.orgId, orgId))).get();
        if (!before || before.providerId !== payload.providerId) throw new ApplyError("stale", "The schedule it replaces no longer exists");
        scribeId = before.scribeId;
        const until = dayBefore(payload.validFrom);
        if (until < before.validFrom) throw new ApplyError("stale", "The schedule it replaces starts after the new one");
        if (!before.validUntil || before.validUntil > until) {
          const [ended] = await d.update(wp).set({ validUntil: until }).where(eq(wp.id, before.id)).returning();
          const r = await syncPattern(d, ended!, { previous: before });
          applied.events!.push(...r.events);
          applied.changed.push({ entity: "weekly_pattern", id: before.id, op: "update" });
        }
      }
      const [row] = await d
        .insert(wp)
        .values({
          id: newId("pat"),
          orgId,
          providerId: payload.providerId,
          siteId: payload.siteId,
          weekdays: payload.weekdays,
          startTime: payload.startTime,
          endTime: payload.endTime,
          scribeId,
          validFrom: payload.validFrom,
          validUntil: null,
        })
        .returning();
      const r = await syncPattern(d, row!);
      applied.events!.push(...r.events);
      applied.changed.push({ entity: "weekly_pattern", id: row!.id, op: "create" });
      if (r.touchedIds[0]) applied.changed.push({ entity: "shift", id: r.touchedIds[0], op: "update" });
      return applied;
    }
  }
}
