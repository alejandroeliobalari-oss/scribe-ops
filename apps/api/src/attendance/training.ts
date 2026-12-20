/**
 * Training Shifts (PEO1, docs/adr/0019): the trainee shadows a trainer on the same Provider at the
 * same time. Shared by People > Training and New hire in one step (docs/adr/0042).
 */
import { and, eq, inArray } from "drizzle-orm";
import { localDate, type TrainingPlanInput } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";

import { startsAsDraft } from "../shifts/published";
import { publishedThroughOf } from "../shifts/generate";
import type { Bindings } from "../env";
import { orgZone } from "../org-zone";

const { scribes, shifts } = schema;

export async function bookTrainingShifts(
  env: Bindings,
  ctx: { waitUntil(p: Promise<unknown>): void },
  orgId: string,
  actorUserId: string,
  input: Pick<TrainingPlanInput, "traineeScribeId" | "trainerScribeId" | "trainerShiftIds"> & { kind: "shadow" | "reverse_shadow" },
): Promise<{ created: string[] } | "not_found"> {
  const zone = await orgZone(db(env.DB), orgId);
    const d = db(env.DB);
    const people = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.orgId, orgId), inArray(scribes.id, [input.traineeScribeId, input.trainerScribeId])));
    if (people.length !== 2) return "not_found";
    const source = await d
      .select({ s: shifts, tz: schema.sites.timezone })
      .from(shifts)
      .innerJoin(schema.sites, eq(schema.sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, input.trainerShiftIds), eq(shifts.scribeId, input.trainerScribeId), eq(shifts.status, "assigned")));
    if (!source.length) return "not_found";
    const through = await publishedThroughOf(d, orgId);
    const created: string[] = [];
    for (const { s, tz } of source) {
      const id = newId("shf");
      const draft = startsAsDraft(localDate(s.startsAt, tz || zone), through);
      await d.insert(shifts).values({
        id,
        orgId,
        providerId: s.providerId,
        siteId: s.siteId,
        scribeId: input.traineeScribeId,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        status: "assigned",
        filledAt: nowIso(),
        draft,
        notes: `Training with ${(await d.select({ name: scribes.name }).from(scribes).where(eq(scribes.id, input.trainerScribeId)).get())?.name ?? "trainer"}`,
      });
      await d.insert(schema.trainingShifts).values({ shiftId: id, orgId, traineeScribeId: input.traineeScribeId, trainerScribeId: input.trainerScribeId, trainerShiftId: s.id, kind: input.kind });
      created.push(id);
      if (!draft) publish(ctx, { env: env, orgId }, { type: "shift.scribe_changed", shiftId: id, fromScribeId: null, toScribeId: input.traineeScribeId, actorUserId: actorUserId });
      ctx.waitUntil(emitLive(env, orgId, { entity: "shift", id, op: "create" }));
    }
    // Moving into training on the onboarding board, if they're on it earlier.
    await d
      .update(scribes)
      .set({ onboardingStage: "training", onboardingStageAt: nowIso() })
      .where(and(eq(scribes.id, input.traineeScribeId), inArray(scribes.onboardingStage, ["offer", "paperwork"])));
    return { created };
}
