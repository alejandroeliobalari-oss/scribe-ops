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
  "task_rule",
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
  /** Time Card Corrections and their settings (docs/adr/0018). */
  "time_card",
  /** Settings > Schedule (overtime limits). */
  "schedule_settings",
  /** Settings > Features: flags changed, so every client refetches /api/me. */
  "feature_flag",
  /** Holidays, Site closures and Provider out of office; Shift Presets; saved calendar filters (workstream 3). */
  "closure",
  "shift_preset",
  "saved_view",
  /** Workstream 6: Shift Comments, Notices (and acknowledgements), Clinic Contacts, messaging settings and reminders. */
  "shift_comment",
  "notice",
  "clinic_contact",
  "messaging",
  /** Coverage: Shift Swaps, the Standby list, pairing preferences, auto-drafts and Settings > Coverage (docs/adr/0015). */
  "coverage",
  /** Day Notes and the Daily Ops Log (round two, workstream 1). */
  "day_note",
  /** Admin and reliability (round two, workstream 8): data health, settings history, access review, handovers, jobs and usage. */
  "admin_health",
  /** Scribe Change Requests (docs/adr/0023). */
  "scribe_change",
  /** Chat (docs/adr/0024): id is the channel that changed; clients refetch only channels they have. */
  "chat",
  /** Scribe portal round two (docs/adr/0027): Document centre entries. */
  "portal",
  /** Round-three onboarding (docs/adr/0042): New hire and New chief runs. */
  "onboarding",
  /** Snoozed Tasks and approvals (docs/adr/0044): id is the user who snoozed; their lists refetch. */
  "snooze",
  /** Senior Chief and leadership tools (docs/adr/0048): goals, check-in topics, day summaries, check-ins, preference summaries. */
  "leadership",
] as const;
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
