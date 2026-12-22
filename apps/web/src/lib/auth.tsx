import { createContext, useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Me, Permission } from "@scribe-ops/shared";
import { API_URL, ApiError, get, leaveIfShut } from "./api";
import { setOrgZone } from "./org-zone";

/**
 * index.html starts the first "who am I" request before the app's code has loaded. Use that
 * answer once (same origin only), then ask normally.
 */
function takeEarlyMe(): Promise<Response> | undefined {
  const w = window as unknown as { __rosterMe?: Promise<Response> };
  const early = w.__rosterMe;
  delete w.__rosterMe;
  return API_URL ? undefined : early;
}

async function fetchMe(): Promise<Me> {
  const early = takeEarlyMe();
  const res = early ? await early.catch(() => undefined) : undefined;
  if (!res) return get<Me>("/api/me");
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    leaveIfShut(body);
    throw new ApiError(res.status, body);
  }
  return (await res.json()) as Me;
}

const MeContext = createContext<Me | null>(null);

export function useMeQuery() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await fetchMe();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        // A session for another company's address, a paused company (docs/adr/0067), or support access that ended: signed out here.
        if (e instanceof ApiError && e.status === 403 && ["wrong_company", "company_suspended", "support_ended"].includes((e.body as { error?: string } | null)?.error ?? "")) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    // Offline, the service worker answers from its copy (MOB2) instead of the query pausing.
    networkMode: "offlineFirst",
  });
}

export function MeProvider({ me, children }: { me: Me; children: ReactNode }) {
  // Before children render, so every date helper uses the company's zone (docs/adr/0068).
  setOrgZone(me.orgTimezone);
  return <MeContext.Provider value={me}>{children}</MeContext.Provider>;
}

/** The signed-in user. Only use inside the signed-in app shell. */
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("useMe outside MeProvider");
  return me;
}

/** The company's time zone, for components that show or depend on it. */
export function useOrgZone(): string {
  return useMe().orgTimezone;
}

/** "name@yourcompany.com", from the company's sign-in rule when it has one, for work email fields. */
export const useEmailExample = (): string => `name@${useMe().company?.emailDomain ?? "yourcompany.com"}`;

/** The signed-in user when inside the signed-in app, else null (sign-in page, public pages). */
export function useMeMaybe(): Me | null {
  return useContext(MeContext);
}

/** Whether the signed-in manager has a permission (packages/shared/src/access.ts). The API enforces it too. */
export function useCan(permission: Permission): boolean {
  return useMe().permissions.includes(permission);
}
