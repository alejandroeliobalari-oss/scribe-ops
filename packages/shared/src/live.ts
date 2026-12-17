/**
 * Live sync contract. The API broadcasts a LiveEvent to every connected
 * client of the org after each write; clients refetch the affected entity.
 */
import { z } from "zod";

export const LIVE_ENTITIES = [
  "site",
  "provider",
  "scribe",
  "site_training",
  "weekly_pattern",
  "shift",
  "shift_request",
  "drop_request",
  "preference_document",
  "intro_meeting",
  "email_template",
  /** Sent/pending emails, the Google connection and Settings > Email. */
  "email",
  "task",
  "suggestion",
  /** Google Sheet sources for the directories (Sheet sync). */
  "sheet_source",
  /** Divisions and the managers on the team (Settings > Team). */
  "division",
  "team",
  /** Activity Log entries (admin Activity page). */
  "activity",
  /** A user's notifications changed; each client refetches its own. */
  "notification",
  /** Time Off Requests (portal and managers). */
  "time_off",
  /** Settings > Schedule (overtime limits). */
  "schedule_settings",
  /** Coverage: Shift Swaps, the Standby list, pairing preferences, auto-drafts and Settings > Coverage (docs/adr/0013). */
  "coverage",
] as const;
export const LiveEntity = z.enum(LIVE_ENTITIES);
export type LiveEntity = z.infer<typeof LiveEntity>;

export const LiveEvent = z.object({
  entity: LiveEntity,
  id: z.string(),
  op: z.enum(["create", "update", "delete"]),
  at: z.string(),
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
  }),
  z.object({ type: z.literal("shift.opened"), shiftId: z.string() }),
  z.object({ type: z.literal("shift.filled"), shiftId: z.string(), scribeId: z.string() }),
  /** A Scribe got a Shift they asked for in the scribe portal; fromScribeId is set when it was a Posted Shift. */
  z.object({ type: z.literal("shift.picked_up"), shiftId: z.string(), scribeId: z.string(), fromScribeId: z.string().nullable() }),
]);
export type DomainEvent = z.infer<typeof DomainEvent>;
