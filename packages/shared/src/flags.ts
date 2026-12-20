/**
 * Feature names (docs/adr/0015). Settings > Features is gone (Ale, 2026-12-17): every feature in
 * this list is simply on. The list stays so code that names a feature keeps type-checking:
 * - API: `requireFlag("x")`, `flagOn(c, "x")`, `orgFlagOn(env, orgId, "x")` (apps/api/src/ops/flags.ts)
 * - Web: `useFlag("x")` (apps/web/src/lib/flags.ts)
 * all answer true. New features need no entry here; ship them on. A feature that emails people
 * outside the team or needs paid setup gets its own switch where it lives (Settings > Reports,
 * Settings > Security), off until someone turns it on.
 */
import { z } from "zod";

export interface FeatureFlagDef {
  key: string;
  label: string;
  /** One sentence on what it does. */
  description: string;
  /** Unused since Settings > Features was removed: every feature is on. */
  defaultOn?: boolean;
  audience?: "managers" | "scribes" | "everyone";
  orgOnly?: boolean;
}

export const FEATURE_FLAGS = [
  // Workstream 1: platform, security and ops
  { key: "whats_new", label: "What's new panel", description: "Shows managers and scribes what changed after each release.", defaultOn: true, audience: "everyone" },
  // The nightly run has its own switch in Settings > Security, off until Roster is paid for (needs Cloudflare R2).
  { key: "nightly_backups", label: "Nightly backups", description: "Copies the whole database to Cloudflare R2 every night and keeps 30 days. Needs R2 turned on in Cloudflare.", defaultOn: false, audience: "managers", orgOnly: true },
  { key: "session_controls", label: "Idle sign-out", description: "Signs people out after the idle time set in Settings > Security, for shared clinic computers.", defaultOn: false, audience: "everyone" },
  // Workstream 8: reports, AI and admin tools
  { key: "reports", label: "More reports", description: "Division comparison, coverage per provider, call-out patterns, overtime and incentive spend, headcount and hours saved on Metrics.", defaultOn: false, audience: "managers" },
  { key: "coverage_forecast", label: "Coverage forecast", description: "Expected gaps for the next 8 weeks and open shifts likely to go unfilled, on Metrics and Coverage.", defaultOn: false, audience: "managers" },
  { key: "briefing_email", label: "Monday briefing", description: "A short Monday email to each manager: gaps, departures, overtime risks and pending requests.", defaultOn: false, audience: "managers" },
  { key: "leadership_report", label: "Monthly leadership report", description: "A monthly summary email to leadership on the 1st (recipients in Settings > Reports).", defaultOn: false, audience: "managers", orgOnly: true },
  { key: "admin_search", label: "Search and command palette", description: "Find any scribe, provider, site, shift or task from one box, and press Cmd-K (Ctrl-K) to jump anywhere.", defaultOn: false, audience: "managers" },
  { key: "view_as", label: "View as", description: "Senior managers can use Roster exactly as a scribe, chief or client would, to try each user type out.", defaultOn: false, audience: "managers", orgOnly: true },
  { key: "cover_when_away", label: "Cover when away", description: "Hand your notifications and divisions to another manager for the dates you're off.", defaultOn: false, audience: "managers" },
  { key: "division_settings", label: "Per-division settings", description: "Overtime limits and the WhatsApp group for Announcements can differ by division.", defaultOn: false, audience: "managers", orgOnly: true },
  { key: "restore_deleted", label: "Restore deleted records", description: "Deleted shifts, providers and tasks can be brought back from Activity for 90 days.", defaultOn: false, audience: "managers", orgOnly: true },
  { key: "command_bar", label: "Command bar", description: "Type a change in plain English in Search (\"Move Sam's Tuesday shifts to Jordan\"); it becomes a suggestion to approve.", defaultOn: false, audience: "managers" },
  { key: "clinic_schedule_emails", label: "Read clinic schedule emails", description: "When a provider emails a new regular schedule, the assistant proposes the change for review.", defaultOn: false, audience: "managers", orgOnly: true },
  { key: "auto_close_tasks", label: "Auto-close linked tasks", description: "Tasks about a shift close on their own when the shift is filled or cancelled, or the request is decided.", defaultOn: false, audience: "managers", orgOnly: true },
  { key: "automation_rules", label: "Automation rules", description: "Simple when-this-then-that rules, such as notifying a scribe's Chief Scribe when they go on probation.", defaultOn: false, audience: "managers", orgOnly: true },
  { key: "scribe_summary", label: "Scribe history summary", description: "One-paragraph AI summary of a scribe's record for reviews and references.", defaultOn: false, audience: "managers" },
  // Workstream 7: attendance, people and providers (docs/adr/0019)
  { key: "attendance", label: "Clock in and attendance", description: "Scribes clock in and out from the portal; managers see lateness, no-shows, the payroll timesheet and hours reconciliation.", defaultOn: false, audience: "everyone" },
  { key: "overtime_approval", label: "Overtime approval", description: "A shift assignment that goes over the overtime limit waits for a Senior Chief Scribe or Account Manager to approve it.", defaultOn: false, audience: "managers" },
  { key: "people_tools", label: "People tools", description: "Training schedule, onboarding board, requirement expiry, offboarding checklist, manager notes, skills, retention risk and probation reviews.", defaultOn: false, audience: "managers" },
  { key: "provider_tools", label: "Provider tools", description: "Provider onboarding checklist, needed skills, read-only schedule links, and an Updated badge on preference sheets for scribes.", defaultOn: false, audience: "everyone" },
  { key: "provider_pulse", label: "Provider pulse", description: "Emails each provider a one-question monthly rating link on the 1st.", defaultOn: false, audience: "managers", orgOnly: true },
  // Scribe directory and profiles (docs/adr/0023)
  { key: "scribe_profiles", label: "Scribe profiles and change requests", description: "Scribes belong to one or more divisions, get a full profile page; Chief Scribes edit their divisions' scribes and send change requests for others; scribes get a directory with phones and see what's on file.", defaultOn: false, audience: "everyone" },
  // Chat (docs/adr/0024)
  { key: "chat", label: "Chat", description: "A live chat in Roster: a Main chat for open shifts and call-outs, Announcements, division channels, topic channels managers create, and direct messages.", defaultOn: false, audience: "everyone" },
] as const satisfies readonly FeatureFlagDef[];

export type FeatureFlagKey = (typeof FEATURE_FLAGS)[number]["key"];
export const FEATURE_FLAG_KEYS = FEATURE_FLAGS.map((f) => f.key) as [FeatureFlagKey, ...FeatureFlagKey[]];
export const FeatureFlagKey = z.enum(FEATURE_FLAG_KEYS);

export function flagDef(key: string): FeatureFlagDef | undefined {
  return (FEATURE_FLAGS as readonly FeatureFlagDef[]).find((f) => f.key === key);
}

/** Kept for older callers: a saved choice from the retired Settings > Features. Ignored. */
export interface FlagOverride {
  flag: string;
  divisionId: string | null;
  enabled: boolean;
}
export type FlagScope = "all" | readonly string[];

/** Every feature is on. The extra arguments are ignored and only kept for older callers. */
export function resolveFlag(_key: string, _overrides?: readonly FlagOverride[], _scope?: FlagScope): boolean {
  return true;
}

/** Every known feature, all on, for /api/me. */
export function resolveFlags(_overrides?: readonly FlagOverride[], _scope?: FlagScope): Record<string, boolean> {
  return Object.fromEntries(FEATURE_FLAGS.map((f) => [f.key, true]));
}
