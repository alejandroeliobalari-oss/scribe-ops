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

export const PERMISSIONS = [
  "schedule",
  "edit_directory",
  "settings",
  "team",
  "structure",
  "manage_roles",
  "assign_tasks",
  "approve_overtime",
  "view_as",
  "top_access",
] as const;
export const Permission = z.enum(PERMISSIONS);
/**
 * schedule          use the admin app: calendar, Open Shifts, approvals, Tasks, Review, emails, metrics
 * edit_directory    change Sites, Providers (and their Sites and preference documents), Scribes, Site Training, Sheets
 * settings          email, Google and assistant settings, Email Templates
 * team              invite managers, set their roles and groups, manage Divisions
 * structure         change the org structure: levels, groups, where sites sit, the wall (split from team, docs/adr/0065)
 * manage_roles      create and change roles in Settings > Roles (docs/adr/0065)
 * assign_tasks      give Tasks (and Task rules) to other managers and set their deadlines
 * approve_overtime  approve overtime; others' overtime assignments wait for someone with it
 * view_as           see Roster as another user, read-only
 * top_access        manage people with top access (Senior Account Managers) and assign Clients to senior managers
 */
export type Permission = z.infer<typeof Permission>;

/** Labels and help for each permission, grouped for the Roles page (docs/adr/0065). */
export const PERMISSION_INFO: Record<Permission, { label: string; help: string; group: "Daily work" | "Directory and settings" | "Team and access" }> = {
  schedule: { label: "Use the admin app", help: "Calendar, open shifts, approvals, tasks, emails and metrics for the groups they reach.", group: "Daily work" },
  assign_tasks: { label: "Give tasks to others", help: "Give tasks and task rules to other managers, and set or move their deadlines.", group: "Daily work" },
  approve_overtime: { label: "Approve overtime", help: "Overtime others assign waits for someone with this.", group: "Daily work" },
  edit_directory: { label: "Edit the directory", help: "Change sites, providers, scribes, site training and sheets.", group: "Directory and settings" },
  settings: { label: "Change settings", help: "Company settings, email, Google, the assistant and email templates.", group: "Directory and settings" },
  team: { label: "Manage managers", help: "Add and remove managers, choose their roles and the groups they're assigned.", group: "Team and access" },
  structure: { label: "Change the structure", help: "Levels, groups, where sites belong and which level walls workers apart.", group: "Team and access" },
  manage_roles: { label: "Manage roles", help: "Create roles and choose what each one can do.", group: "Team and access" },
  view_as: { label: "View as someone else", help: "See Roster the way another person does, read-only.", group: "Team and access" },
  top_access: { label: "Top access", help: "Add, change or remove people with top access, and assign clients to senior managers.", group: "Team and access" },
};

export const MANAGER_ROLES = ["account_manager", "senior_chief", "chief_scribe"] as const satisfies readonly Role[];
export type ManagerRole = (typeof MANAGER_ROLES)[number];
export const ManagerRole = z.enum(MANAGER_ROLES);

/** The three built-in manager roles, as they were before roles became org data: every company's starting point. */
const GRANTS: Record<Role, readonly Permission[]> = {
  account_manager: PERMISSIONS,
  senior_chief: PERMISSIONS.filter((p) => p !== "top_access"),
  chief_scribe: ["schedule"],
  scribe: [],
  client: [],
  provider: [],
};

/** The default permissions of a built-in role. A user's actual permissions come from their role (SessionUser.permissions). */
export function permissionsOf(role: Role): Permission[] {
  return [...GRANTS[role]];
}

/** Whether a built-in role has `permission` by default. For a signed-in user use allowed(user, permission). */
export function can(role: Role, permission: Permission): boolean {
  return GRANTS[role].includes(permission);
}

/** Whether a user (with permissions from their role, custom or built-in) may do something. */
export function allowed(user: { role: Role; permissions?: readonly Permission[] }, permission: Permission): boolean {
  return user.permissions ? isManager(user.role) && user.permissions.includes(permission) : can(user.role, permission);
}

export function isManager(role: Role): role is ManagerRole {
  return (MANAGER_ROLES as readonly Role[]).includes(role);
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
export function canAssignRole(
  actor: { role: Role; userId: string; permissions?: readonly Permission[] },
  target: { userId?: string; from?: Role; to: Role; fromTop?: boolean; toTop?: boolean },
): boolean {
  if (!allowed(actor, "team")) return false;
  if (target.userId && target.userId === actor.userId) return false;
  // Top access = the Senior Account Manager role, or a custom role with top_access (docs/adr/0065).
  const fromTop = target.fromTop ?? target.from === "account_manager";
  const toTop = target.toTop ?? target.to === "account_manager";
  const touchesTop = fromTop || (toTop && target.from !== undefined);
  if (touchesTop && !allowed(actor, "top_access")) return false;
  return isManager(target.to);
}

// ---- Roles as org data (readiness WS2, docs/adr/0065) ----------------------

/**
 * Reach: which part of the org a role's holders act on. "all" = every group (a senior
 * manager; one may still be limited to assigned Clients, as today); "assigned" = only the groups
 * they're assigned in Settings > Structure, and everything below them.
 */
export const ROLE_REACHES = ["all", "assigned"] as const;
export const RoleReach = z.enum(ROLE_REACHES);
export type RoleReach = z.infer<typeof RoleReach>;

/** Each manager kind's built-in role. Their id is the kind itself; custom roles have ids like rol_... */
export const BUILTIN_ROLE_INFO: Record<ManagerRole, { name: string; description: string; reach: RoleReach }> = {
  account_manager: { name: "Senior Account Manager", description: "Oversees everything. Has every permission, including top access.", reach: "all" },
  senior_chief: { name: "Senior Chief Scribe", description: "Manages the chiefs, sites, the scribe roster, training, provider assignments, settings and the team.", reach: "all" },
  chief_scribe: { name: "Chief Scribe", description: "Runs scheduling for the providers in the groups they're assigned. Sees directories read-only.", reach: "assigned" },
};

export const isBuiltinRoleId = (id: string): id is ManagerRole => (MANAGER_ROLES as readonly string[]).includes(id);

/**
 * The manager kind stored on users.role for a role. Code that hasn't moved to permissions (and
 * reach-based scoping) reads the kind, so a custom role behaves like the built-in it matches:
 * top access = Senior Account Manager, reach "all" = Senior Chief Scribe, "assigned" = Chief Scribe.
 */
export function kindOfRole(role: { id: string; reach: RoleReach; permissions: readonly Permission[] }): ManagerRole {
  if (isBuiltinRoleId(role.id)) return role.id;
  if (role.permissions.includes("top_access")) return "account_manager";
  return role.reach === "all" ? "senior_chief" : "chief_scribe";
}

export interface RoleView {
  /** "account_manager" | "senior_chief" | "chief_scribe" for built-ins, else rol_... */
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  reach: RoleReach;
  builtin: boolean;
  /** Managers who have it now. */
  holders: { userId: string; name: string }[];
  /** True when a built-in role was changed from Roster's default. */
  changed: boolean;
}

export interface RolesPage {
  roles: RoleView[];
  /** The viewer may create and change roles. */
  canEdit: boolean;
  /** Permissions the viewer holds: they can only give these. */
  mine: Permission[];
  /** The viewer's own role id: they can't take Manage roles off it. */
  myRoleId: string | null;
}

const roleName = z.string().trim().min(1, "Give the role a name.").max(60);
export const RoleInput = z.object({
  name: roleName,
  description: z.string().trim().max(200).default(""),
  permissions: z.array(Permission).default([]),
  reach: RoleReach.default("assigned"),
});
export type RoleInput = z.infer<typeof RoleInput>;
export const RolePatch = RoleInput.partial();
export type RolePatch = z.infer<typeof RolePatch>;

/** Problems with a role's settings, worded for the form; empty when it's fine. */
export function roleProblems(r: { permissions: readonly Permission[]; reach: RoleReach }): string[] {
  const out: string[] = [];
  if (r.permissions.length && !r.permissions.includes("schedule")) out.push("Every manager role needs Use the admin app.");
  if (r.permissions.includes("top_access") && r.reach !== "all") out.push("Top access needs the role to reach every group.");
  return out;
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
  /** A custom role (rol_..., docs/adr/0065). When set, `role` is taken from it (kindOfRole). */
  roleId: z.string().min(1).nullish(),
  /** Divisions a Chief Scribe manages; ignored for senior roles. */
  divisionIds: z.array(z.string().min(1)).default([]),
});
export type TeamMemberInput = z.infer<typeof TeamMemberInput>;

// divisionIds has no default here: leaving it out keeps the manager's Divisions.
export const TeamMemberPatch = TeamMemberInput.omit({ email: true, divisionIds: true })
  .partial()
  .extend({ divisionIds: z.array(z.string().min(1)).optional() });
export type TeamMemberPatch = z.infer<typeof TeamMemberPatch>;

export interface TeamMemberView {
  userId: string;
  name: string;
  email: string;
  role: ManagerRole;
  /** Their role's id (a built-in kind or rol_...) and name (docs/adr/0065). Optional for older API responses. */
  roleId?: string;
  roleName?: string;
  divisionIds: string[];
  /** False until they first sign in with Google. */
  hasSignedIn: boolean;
  /** When they were added (invited). Optional for older API responses. */
  invitedAt?: string;
}
