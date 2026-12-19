/**
 * Data hooks for the client tools (ideas round three, workstream 5, docs/adr/0046). API:
 * apps/api/src/routes/client-tools.ts. A Client login's own pages use "mine"; managers pass the
 * Client's id. The client portal has no live updates, so its writes refresh its own queries.
 */
import { useQuery } from "@tanstack/react-query";
import type { ClientConcernView, ClientHome, ClientPickLists, ClientToolsDetail, ClientUpcoming, CoverageAskView, SatisfactionSummary } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const CT = "/api/client-tools";

/** The client login's own queries: every write in the client portal refreshes these. */
export const MINE_KEYS: unknown[][] = [["client-tools", "mine"]];
const mineKey = (...rest: string[]) => ["client-tools", "mine", ...rest];

export const useClientHome = () => useQuery({ queryKey: mineKey("home"), queryFn: () => get<ClientHome>(`${CT}/mine/home`), staleTime: Infinity });
export const useMyPicks = () => useQuery({ queryKey: mineKey("picks"), queryFn: () => get<ClientPickLists>(`${CT}/mine/picks`), staleTime: 10 * 60_000 });
export const useMyAsks = () => useQuery({ queryKey: mineKey("asks"), queryFn: () => get<CoverageAskView[]>(`${CT}/mine/asks`) });
export const useMyConcerns = () => useQuery({ queryKey: mineKey("concerns"), queryFn: () => get<ClientConcernView[]>("/api/client-success/mine/concerns") });

/** Next two weeks (CLI1): the login's own Client, or `clientId` for a manager's preview. */
export const useUpcoming = (clientId?: string) =>
  useQuery({
    queryKey: clientId ? liveKey("shift", "client-upcoming", clientId) : mineKey("upcoming"),
    queryFn: () => get<ClientUpcoming>(clientId ? `${CT}/clients/${clientId}/upcoming` : `${CT}/mine/upcoming`),
    staleTime: 60_000,
  });

// ---- Managers, on the client's page

export const asksKey = (id: string) => liveKey("site", "client-asks", id);
export const voiceKey = (id: string) => liveKey("site", "client-voice", id);
export const emailKey = (id: string) => liveKey("site", "client-email", id);

export const useClientAsks = (id: string) => useQuery({ queryKey: asksKey(id), queryFn: () => get<CoverageAskView[]>(`${CT}/clients/${id}/asks`) });
export const useClientVoice = (id: string) => useQuery({ queryKey: voiceKey(id), queryFn: () => get<SatisfactionSummary>(`${CT}/clients/${id}/satisfaction`) });
export const useClientEmail = (id: string) => useQuery({ queryKey: emailKey(id), queryFn: () => get<ClientToolsDetail>(`${CT}/clients/${id}/email`) });
