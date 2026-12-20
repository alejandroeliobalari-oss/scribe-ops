/** Roles as org data (docs/adr/0065): the list every manager reads, and the edits behind Settings > Roles. */
import { useQuery } from "@tanstack/react-query";
import type { RoleView, RolesPage } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

/** Refetches with the team, since role changes are sent as team changes. */
export function useRoles() {
  return useQuery({ queryKey: liveKey("team", "roles"), queryFn: () => get<RolesPage>("/api/roles") });
}

/** Whether this role has top access (only someone with top access manages its holders). */
export const isTop = (r: Pick<RoleView, "permissions"> | undefined) => !!r?.permissions.includes("top_access");
