/**
 * The client wall (docs/adr/0035). ScribeAmerica works for several Clients (e.g. University of
 * Miami); each Client has Sites and Divisions, and Divisions have Scribes. Scribes of different
 * Clients never meet in Roster: they don't see each other's open shifts, directory entries,
 * chats or direct messages (Ale, 2026-12-17: the wall sits by Client; Sites and Divisions inside
 * one Client stay shared).
 *
 * - A Site belongs to at most one Client (client_sites); a Division to at most one (divisions.client_id).
 * - A Client is a university or health system (e.g. University of Miami) with several Sites; its
 *   Providers are grouped by Division. A Scribe is assigned to one or more Providers, possibly
 *   across Divisions (Ale, 2026-12-17).
 * - A Scribe's Clients come from their Home Divisions, the Sites they are trained for and the
 *   Providers they are assigned to (Weekly Patterns). Nothing to keep in step by hand.
 * - The Senior Account Manager and Senior Chief Scribe see every Client. A Chief Scribe sees the
 *   Clients of the Divisions they run.
 * - Nothing is walled until the org has a Client, and a Site with no Client stays open to everyone,
 *   so setting Clients up can go one Site at a time.
 *
 * Pure rules, shared by the API (which enforces them) and the web app.
 */
import { z } from "zod";
import { isManager, seesAllDivisions } from "./access";
import type { Role } from "./domain";

/** The Clients someone sees: "all", or a list (possibly empty). */
export type ClientScope = "all" | readonly string[];

/** A Scribe's Clients: the Clients of their Divisions (Home Divisions and assigned Providers' Divisions) and of their Sites (trained for, or worked at on a pattern). */
export function scribeClientIds(divisionClientIds: readonly (string | null)[], siteClientIds: readonly (string | null)[]): string[] {
  return [...new Set([...divisionClientIds, ...siteClientIds].filter((x): x is string => !!x))].sort();
}

/** The Clients a signed-in person sees. `wallOn` is false while the org has no Clients. */
export function clientScopeFor(a: {
  wallOn: boolean;
  role: Role;
  /** A Chief Scribe's Divisions' Clients. */
  managedDivisionClientIds?: readonly (string | null)[];
  /** A Scribe's own Clients (scribeClientIds). */
  scribeClientIds?: readonly string[];
}): ClientScope {
  if (!a.wallOn || seesAllDivisions(a.role)) return "all";
  if (isManager(a.role)) return [...new Set((a.managedDivisionClientIds ?? []).filter((x): x is string => !!x))].sort();
  return [...(a.scribeClientIds ?? [])];
}

/** Whether someone with this scope sees a Site (and its Shifts). A Site with no Client is open to everyone. */
export function siteInClientScope(siteClientId: string | null | undefined, scope: ClientScope): boolean {
  if (scope === "all" || !siteClientId) return true;
  return scope.includes(siteClientId);
}

/**
 * Whether a viewer sees another Scribe (directory, direct messages, names on shifts).
 * Managers with "all" see everyone; a Chief Scribe also sees Scribes with no Client yet (new
 * hires waiting to be placed); a Scribe only sees Scribes who share a Client with them.
 */
export function scribeInClientScope(otherClientIds: readonly string[], scope: ClientScope, viewerIsManager: boolean): boolean {
  if (scope === "all") return true;
  if (!otherClientIds.length) return viewerIsManager;
  return otherClientIds.some((id) => scope.includes(id));
}

/** Two people can message each other when either is a manager in scope, or they share a Client. */
export function shareAClient(a: readonly string[], b: readonly string[]): boolean {
  return a.some((x) => b.includes(x));
}

/** A Client on the Clients page: its Sites, Divisions, home chat and how many Scribes it has. */
export const ClientOverview = z.object({
  id: z.string(),
  name: z.string(),
  sites: z.array(z.object({ id: z.string(), name: z.string() })),
  divisions: z.array(z.object({ id: z.string(), name: z.string(), chiefs: z.array(z.string()) })),
  scribeCount: z.number(),
  chatChannelId: z.string().nullable(),
  /** "Our own" (docs/adr/0070): the company's own locations; no client logins, emails or health. */
  internal: z.boolean().optional(),
});
export type ClientOverview = z.infer<typeof ClientOverview>;

export const ClientsPage = z.object({
  clients: z.array(ClientOverview),
  /** Sites and Divisions not in any Client yet: open to every Scribe until placed. */
  unplacedSites: z.array(z.object({ id: z.string(), name: z.string() })),
  unplacedDivisions: z.array(z.object({ id: z.string(), name: z.string() })),
  /** Active Scribes with no Client: they see only unplaced Sites until a Home Division or Site training places them. */
  unplacedScribes: z.array(z.object({ id: z.string(), name: z.string() })),
  /** Senior Chief Scribes and the Clients they're assigned; empty = every Client. Only senior roles get this list. */
  seniorChiefs: z.array(z.object({ userId: z.string(), name: z.string(), clientIds: z.array(z.string()) })),
  /** Whether the viewer may assign Senior Chief Scribes to Clients (the Senior Account Manager). */
  canAssignSeniors: z.boolean(),
});
export type ClientsPage = z.infer<typeof ClientsPage>;

/** PUT /clients/:id/divisions: the Divisions that belong to this Client. A Division moved here leaves its old Client. */
export const SetClientDivisionsInput = z.object({ divisionIds: z.array(z.string().min(1)).max(100) });
export type SetClientDivisionsInput = z.infer<typeof SetClientDivisionsInput>;

/** PUT /clients/seniors/:userId: the Clients a Senior Chief Scribe looks after. Empty = every Client. */
export const SetSeniorClientsInput = z.object({ clientIds: z.array(z.string().min(1)).max(100) });
export type SetSeniorClientsInput = z.infer<typeof SetSeniorClientsInput>;
