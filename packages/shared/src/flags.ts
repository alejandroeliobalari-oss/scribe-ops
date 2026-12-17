/**
 * Feature flags (docs/adr/0015). Every new feature ships behind a flag, so it can be turned on
 * for one Division first, then the whole org, then left on by default.
 *
 * Add a flag: one entry in FEATURE_FLAGS below (keep your workstream's entries together).
 * - API: `requireFlag("my_flag")` on a route, or `await flagOn(c, "my_flag")` (apps/api/src/ops/flags.ts).
 * - Web: `useFlag("my_flag")` (apps/web/src/lib/flags.ts) to hide UI.
 * Remove the flag once the feature is on everywhere and has settled.
 */
import { z } from "zod";

export interface FeatureFlagDef {
  key: string;
  label: string;
  /** One sentence for Settings > Features. */
  description: string;
  /** On when nobody has turned it on or off. New features start off. */
  defaultOn: boolean;
  /** Who it is for, so Settings can explain where it shows. */
  audience: "managers" | "scribes" | "everyone";
  /** Only an org-wide choice makes sense (e.g. backups, which hold every Division). */
  orgOnly?: boolean;
}

export const FEATURE_FLAGS = [
  // Workstream 1: platform, security and ops
  { key: "whats_new", label: "What's new panel", description: "Shows managers and scribes what changed after each release.", defaultOn: true, audience: "everyone" },
  // Off until Roster is paid for (Ale, 2026-12-17): needs Cloudflare R2. D1 Time Travel covers restores meanwhile.
  { key: "nightly_backups", label: "Nightly backups", description: "Copies the whole database to Cloudflare R2 every night and keeps 30 days. Needs R2 turned on in Cloudflare.", defaultOn: false, audience: "managers", orgOnly: true },
  { key: "session_controls", label: "Idle sign-out", description: "Signs people out after the idle time set in Settings > Security, for shared clinic computers.", defaultOn: false, audience: "everyone" },
  // Other workstreams: add your flags below this line.
  // Workstream 7: attendance, people and providers (docs/adr/0019)
  { key: "attendance", label: "Clock in and attendance", description: "Scribes clock in and out from the portal; managers see lateness, no-shows, the payroll timesheet and hours reconciliation.", defaultOn: false, audience: "everyone" },
  { key: "overtime_approval", label: "Overtime approval", description: "A shift assignment that goes over the overtime limit waits for a Senior Chief Scribe or Account Manager to approve it.", defaultOn: false, audience: "managers" },
  { key: "people_tools", label: "People tools", description: "Training schedule, onboarding board, requirement expiry, offboarding checklist, manager notes, skills, retention risk and probation reviews.", defaultOn: false, audience: "managers" },
  { key: "provider_tools", label: "Provider tools", description: "Provider onboarding checklist, needed skills, read-only schedule links, and an Updated badge on preference sheets for scribes.", defaultOn: false, audience: "everyone" },
  { key: "provider_pulse", label: "Provider pulse", description: "Emails each provider a one-question monthly rating link on the 1st.", defaultOn: false, audience: "managers", orgOnly: true },
] as const satisfies readonly FeatureFlagDef[];

export type FeatureFlagKey = (typeof FEATURE_FLAGS)[number]["key"];
export const FEATURE_FLAG_KEYS = FEATURE_FLAGS.map((f) => f.key) as [FeatureFlagKey, ...FeatureFlagKey[]];
export const FeatureFlagKey = z.enum(FEATURE_FLAG_KEYS);

export function flagDef(key: string): FeatureFlagDef | undefined {
  return (FEATURE_FLAGS as readonly FeatureFlagDef[]).find((f) => f.key === key);
}

/** A saved choice: the whole org (divisionId null) or one Division. */
export interface FlagOverride {
  flag: string;
  divisionId: string | null;
  enabled: boolean;
}

/**
 * Whose Divisions a user is in: "all" for senior roles, a Chief Scribe's Divisions, or [] for
 * Scribes (who belong to no Division, so they follow the org choice).
 */
export type FlagScope = "all" | readonly string[];

/**
 * Whether a flag is on for a user. A Division choice wins over the org choice, which wins over
 * the default. A Chief Scribe in several Divisions gets the feature if any of them has it on.
 * Senior roles ("all") also see it when any Division has it on, so they can try what their
 * Chief Scribes see.
 */
export function resolveFlag(key: string, overrides: readonly FlagOverride[], scope: FlagScope): boolean {
  const mine = overrides.filter((o) => o.flag === key);
  const org = mine.find((o) => o.divisionId === null);
  const fallback = org ? org.enabled : (flagDef(key)?.defaultOn ?? false);
  const division = mine.filter((o) => o.divisionId !== null && (scope === "all" || scope.includes(o.divisionId)));
  if (scope === "all") return fallback || division.some((o) => o.enabled);
  if (division.length) return division.some((o) => o.enabled);
  return fallback;
}

/** Every known flag resolved for a user, for /api/me. */
export function resolveFlags(overrides: readonly FlagOverride[], scope: FlagScope): Record<string, boolean> {
  return Object.fromEntries(FEATURE_FLAGS.map((f) => [f.key, resolveFlag(f.key, overrides, scope)]));
}

export const FlagOverrideInput = z.object({
  divisionId: z.string().min(1).nullable(),
  /** null removes the choice, going back to the org choice or the default. */
  enabled: z.boolean().nullable(),
});
export type FlagOverrideInput = z.infer<typeof FlagOverrideInput>;

export const FeatureFlagState = z.object({
  key: z.string(),
  label: z.string(),
  description: z.string(),
  audience: z.enum(["managers", "scribes", "everyone"]),
  orgOnly: z.boolean(),
  defaultOn: z.boolean(),
  /** The org-wide choice, or null for the default. */
  org: z.boolean().nullable(),
  divisions: z.array(z.object({ divisionId: z.string(), enabled: z.boolean() })),
});
export type FeatureFlagState = z.infer<typeof FeatureFlagState>;
