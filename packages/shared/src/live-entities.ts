/**
 * The entities a LiveEvent can name (live.ts holds the full contract). Kept apart from live.ts,
 * with no zod, so the web app's start-up code can check events without loading zod
 * (docs/performance.md).
 */
export const LIVE_ENTITIES = [
  /** Settings > Training steps: paths and their versions (docs/adr/0057). */
  "training_path",
  /** Settings > Shift rules: the org's rule versions (docs/adr/0064). */
  "shift_rules",
  /** Settings > Words (docs/adr/0066): every client refetches /api/me, which carries the words. */
  "words",
  /** Settings > Company (docs/adr/0073): name, logo, sign-in rule and numbers; every client refetches /api/me. */
  "company",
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
  /** Credential submissions and the credentials on file (docs/adr/0058). */
  "credential",
  /** First-run setup (docs/adr/0072): a step was done or skipped, or setup was finished. */
  "setup",
] as const;

type Entity = (typeof LIVE_ENTITIES)[number];
const ENTITIES = new Set<string>(LIVE_ENTITIES);
const OPS = new Set(["create", "update", "delete"]);

/** Same rules as LiveEvent.safeParse (live.ts), checked by hand. Null when the message isn't a LiveEvent. */
export function readLiveEvent(raw: unknown): {
  entity: Entity;
  id: string;
  op: "create" | "update" | "delete";
  at: string;
  by?: { id: string; initials: string };
} | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.entity !== "string" || !ENTITIES.has(e.entity)) return null;
  if (typeof e.id !== "string" || typeof e.at !== "string" || typeof e.op !== "string" || !OPS.has(e.op)) return null;
  let by: { id: string; initials: string } | undefined;
  if (e.by !== undefined) {
    const b = e.by as Record<string, unknown> | null;
    if (!b || typeof b !== "object" || typeof b.id !== "string" || typeof b.initials !== "string" || b.initials.length > 3) return null;
    by = { id: b.id, initials: b.initials };
  }
  return { entity: e.entity as Entity, id: e.id, op: e.op as "create" | "update" | "delete", at: e.at, ...(by ? { by } : {}) };
}
