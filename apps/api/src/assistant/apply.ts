/**
 * Owned by workstream: AI assistant. Applies an approved Suggestion. Each kind writes the
 * same rows its owning module would (directory, open shifts), and is the only path by which
 * an AI-proposed change reaches the data (docs/adr/0006).
 * TODO after the parallel workstreams merge: call their service functions instead of
 * writing rows here (drop/shift requests: open-shifts module; scribe/provider edits: directory).
 */
import { and, eq, gt } from "drizzle-orm";
import type { z } from "zod";
import { pickupBlock, type LiveEntity, type SuggestionPayload, type TaskInput } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import { dateIn } from "./util";
import type { Bindings } from "../env";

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
}

export async function createTask(
  env: Bindings,
  orgId: string,
  input: z.input<typeof TaskInput>,
  source: "manual" | "email" | "whatsapp" | "change_request",
  gmailMessageId: string | null = null,
  createdBy: string | null = null,
): Promise<typeof schema.tasks.$inferSelect> {
  const row = {
    id: newId("tsk"),
    orgId,
    title: input.title,
    details: input.details ?? null,
    dueDate: input.dueDate ?? null,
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
      const block = scribe ? pickupBlock(scribe, dateIn(new Date())) : "inactive";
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
      const exists = await d.select({ id: s.id }).from(s).where(eq(s.workEmail, payload.scribe.workEmail)).get();
      if (exists) throw new ApplyError("duplicate", "A scribe with that work email already exists");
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
  }
}
