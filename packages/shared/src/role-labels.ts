import type { Role } from "./domain";

/** Kept apart from access.ts (which needs zod) so start-up code can use it without loading zod. */
export const ROLE_LABELS: Record<Role, string> = {
  account_manager: "Senior Account Manager",
  senior_chief: "Senior Chief Scribe",
  chief_scribe: "Chief Scribe",
  scribe: "Scribe",
  client: "Client",
};
