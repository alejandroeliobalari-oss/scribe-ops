/**
 * Manager roles and what each may do (docs/adr/0011). Pure rules shared by the API
 * (which enforces them) and the web app (which hides what a user can't use).
 *
 * - Senior Account Manager: oversees everything; full access.
 * - Senior Chief Scribe: manages the Chief Scribes, Sites, the Scribe roster, Site Training,
 *   Provider assignments, settings and the team; sees every Division.
 * - Chief Scribe: runs scheduling (Shifts, Weekly Patterns, Open Shifts, approvals, time off,
 *   Tasks, emails) for the Providers in the Divisions they manage, at any Site; sees
 *   directories read-only. Sites (locations) and Scribes are shared by every Division.
 * - Scribe: scribe portal only.
 * - Client: a read-only login for someone at a Client; client portal metrics only (docs/adr/0036).
 * - Provider: a Provider or someone on their clinic team; the provider portal for their own
 *   Providers only (docs/adr/0051). Invited by senior roles.
 */
import { z } from "zod";
import type { Role } from "./domain";

export const PERMISSIONS = ["schedule", "edit_directory", "settings", "team"] as const;
export const Permission = z.enum(PERMISSIONS);
/**
 * schedule        use the admin app: calendar, Open Shifts, approvals, Tasks, Review, emails, metrics
 * edit_directory  change Sites, Providers (and their Sites and preference documents), Scribes, Site Training, Sheets
 * settings        email, Google and assistant settings, Email Templates
 * team            invite managers, set roles, manage Divisions
 */
export type Permission = z.infer<typeof Permission>;

export const MANAGER_ROLES = ["account_manager", "senior_chief", "chief_scribe"] as const satisfies readonly Role[];
export type ManagerRole = (typeof MANAGER_ROLES)[number];
export const ManagerRole = z.enum(MANAGER_ROLES);

export const ROLE_LABELS: Record<Role, string> = {
  account_manager: "Senior Account Manager",
  senior_chief: "Senior Chief Scribe",
  chief_scribe: "Chief Scribe",
  scribe: "Scribe",
  client: "Client",
  provider: "Provider team",
};

const GRANTS: Record<Role, readonly Permission[]> = {
  account_manager: PERMISSIONS,
  senior_chief: PERMISSIONS,
  chief_scribe: ["schedule"],
  scribe: [],
  client: [],
  provider: [],
};

export function permissionsOf(role: Role): Permission[] {
  return [...GRANTS[role]];
}

export function can(role: Role, permission: Permission): boolean {
  return GRANTS[role].includes(permission);
}

export function isManager(role: Role): role is ManagerRole {
  return (MANAGER_ROLES as readonly Role[]).includes(role);
}

/**
 * Logins for people outside the scribe team (Client and Provider logins). They never reach a route
 * that doesn't name their role, never meet anyone in chat and get no live updates.
 */
export function isOutsideLogin(role: Role): role is "client" | "provider" {
  return role === "client" || role === "provider";
}

/** Senior roles see every Division; a Chief Scribe only the ones they manage. */
export function seesAllDivisions(role: Role): boolean {
  return role === "account_manager" || role === "senior_chief";
}

/**
 * The Providers a user may see and act on (with their Shifts at any Site): "all", or the
 * Providers in their Divisions. A Provider with no Division is only visible to senior roles.
 */
export function providersInScope(
  role: Role,
  divisionIds: readonly string[],
  providers: readonly { id: string; divisionId: string | null }[],
): "all" | string[] {
  if (seesAllDivisions(role)) return "all";
  if (!isManager(role)) return [];
  const mine = new Set(divisionIds);
  return providers.filter((p) => p.divisionId !== null && mine.has(p.divisionId)).map((p) => p.id);
}

/**
 * Whether `actor` may give `target` a role. Only users with the team permission manage the
 * team, and nobody may change their own role. Anyone on the team may add a Senior Account
 * Manager (someone has to add the first one), but only a Senior Account Manager may change
 * or remove one, or promote an existing manager to one.
 */
export function canAssignRole(actor: { role: Role; userId: string }, target: { userId?: string; from?: Role; to: Role }): boolean {
  if (!can(actor.role, "team")) return false;
  if (target.userId && target.userId === actor.userId) return false;
  const touchesSam = target.from === "account_manager" || (target.to === "account_manager" && target.from !== undefined);
  if (touchesSam && actor.role !== "account_manager") return false;
  return isManager(target.to);
}

// ---- Divisions and team -------------------------------------------------

export const DivisionInput = z.object({ name: z.string().trim().min(1).max(80) });
export type DivisionInput = z.infer<typeof DivisionInput>;

export interface DivisionView {
  id: string;
  name: string;
  /** Providers in this Division. */
  providerIds: string[];
  /** Chief Scribes who manage it. */
  chiefs: { userId: string; name: string }[];
}

export const TeamMemberInput = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().email(),
  role: ManagerRole,
  /** Divisions a Chief Scribe manages; ignored for senior roles. */
  divisionIds: z.array(z.string().min(1)).default([]),
});
export type TeamMemberInput = z.infer<typeof TeamMemberInput>;

export const TeamMemberPatch = TeamMemberInput.omit({ email: true }).partial();
export type TeamMemberPatch = z.infer<typeof TeamMemberPatch>;

export interface TeamMemberView {
  userId: string;
  name: string;
  email: string;
  role: ManagerRole;
  divisionIds: string[];
  /** False until they first sign in with Google. */
  hasSignedIn: boolean;
  /** When they were added (invited). Optional for older API responses. */
  invitedAt?: string;
}
