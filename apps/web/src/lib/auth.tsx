import { createContext, useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Me, Permission } from "@scribe-ops/shared";
import { ApiError, get } from "./api";

const MeContext = createContext<Me | null>(null);

export function useMeQuery() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await get<Me>("/api/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    // Offline, the service worker answers from its copy (MOB2) instead of the query pausing.
    networkMode: "offlineFirst",
  });
}

export function MeProvider({ me, children }: { me: Me; children: ReactNode }) {
  return <MeContext.Provider value={me}>{children}</MeContext.Provider>;
}

/** The signed-in user. Only use inside the signed-in app shell. */
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("useMe outside MeProvider");
  return me;
}

/** Whether the signed-in manager has a permission (packages/shared/src/access.ts). The API enforces it too. */
export function useCan(permission: Permission): boolean {
  return useMe().permissions.includes(permission);
}
