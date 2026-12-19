import type { Role } from "./domain";

/** Kept apart from access.ts (which needs zod) so start-up code can use it without loading zod. */
export const ROLE_LABELS: Record<Role, string> = {
  account_manager: "Senior Account Manager",
  senior_chief: "Senior Chief Scribe",
  chief_scribe: "Chief Scribe",
  scribe: "Scribe",
  client: "Client",
  provider: "Provider team",
};

/**
 * Logins for people outside the scribe team (Client and Provider logins). They never reach a route
 * that doesn't name their role, never meet anyone in chat and get no live updates.
 */
export function isOutsideLogin(role: Role): role is "client" | "provider" {
  return role === "client" || role === "provider";
}
