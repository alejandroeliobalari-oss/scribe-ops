/**
 * Live sync contract. The API broadcasts a LiveEvent to every connected
 * client of the org after each write; clients refetch the affected entity.
 */
import { z } from "zod";
import { LIVE_ENTITIES } from "./live-entities";


export const LiveEntity = z.enum(LIVE_ENTITIES);
export type LiveEntity = z.infer<typeof LiveEntity>;

export const LiveEvent = z.object({
  entity: LiveEntity,
  id: z.string(),
  op: z.enum(["create", "update", "delete"]),
  at: z.string(),
  /**
   * Who made the change (UI round 3 MOT5), when a signed-in person did: other managers' screens
   * flash the changed shift with these initials. Missing for background jobs.
   */
  by: z.object({ id: z.string(), initials: z.string().max(3) }).optional(),
});
export type LiveEvent = z.infer<typeof LiveEvent>;

/**
 * Domain events other modules react to (e.g. email automation sends a
 * Provider Notice). Emitted by the module that changes the Shift.
 */
export const DomainEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("shift.scribe_changed"),
    shiftId: z.string(),
    fromScribeId: z.string().nullable(),
    toScribeId: z.string().nullable(),
    /** The user who made the change, when one did; they aren't notified about it. */
    actorUserId: z.string().optional(),
    /** "pickup": the Scribe asked for it; pickup emails cover both Scribes (shift.picked_up). */
    via: z.literal("pickup").optional(),
  }),
  z.object({ type: z.literal("shift.opened"), shiftId: z.string() }),
  z.object({ type: z.literal("shift.filled"), shiftId: z.string(), scribeId: z.string() }),
  /** A Scribe got a Shift they asked for in the scribe portal; fromScribeId is set when it was a Posted Shift. */
  z.object({ type: z.literal("shift.picked_up"), shiftId: z.string(), scribeId: z.string(), fromScribeId: z.string().nullable() }),
  /**
   * Draft Shifts became visible to Scribes (docs/adr/0013). Draft Shifts raise no other domain
   * events, so this is the moment subscribers hear about them: openShiftIds are now Open Shifts.
   */
  z.object({
    type: z.literal("schedule.published"),
    through: z.string(),
    shiftIds: z.array(z.string()),
    openShiftIds: z.array(z.string()),
    scribeIds: z.array(z.string()),
    actorUserId: z.string().optional(),
  }),
]);
export type DomainEvent = z.infer<typeof DomainEvent>;
