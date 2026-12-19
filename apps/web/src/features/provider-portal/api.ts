/**
 * Data hooks for the provider portal (docs/adr/0051). API: apps/api/src/routes/provider-portal.ts.
 * A Provider login's own pages use "mine"; managers pass the Provider's id. The provider portal
 * has no live updates, so its writes refresh its own queries.
 */
import { useQuery } from "@tanstack/react-query";
import type { ProviderLoginView, ProviderRequestView, ProviderSchedule, ProviderScribeView } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const PP = "/api/provider-portal";

/** Every write in the provider portal refreshes these. */
export const PROVIDER_MINE_KEY = ["provider-portal", "mine"];
const mineKey = (...rest: string[]) => [...PROVIDER_MINE_KEY, ...rest];

export const useMySchedule = () => useQuery({ queryKey: mineKey("schedule"), queryFn: () => get<ProviderSchedule>(`${PP}/mine/schedule`), staleTime: 60_000, refetchInterval: 5 * 60_000 });
export const useMyScribes = () => useQuery({ queryKey: mineKey("scribes"), queryFn: () => get<ProviderScribeView[]>(`${PP}/mine/scribes`), staleTime: 5 * 60_000 });
export const useMyRequests = () => useQuery({ queryKey: mineKey("requests"), queryFn: () => get<ProviderRequestView[]>(`${PP}/mine/requests`) });

// ---- Managers, on the Providers page

export const portalRequestsKey = (providerId: string) => liveKey("task", "provider-portal", providerId);
export const portalLoginsKey = (providerId: string) => liveKey("team", "provider-logins", providerId);

export const useProviderPortalRequests = (providerId: string) =>
  useQuery({ queryKey: portalRequestsKey(providerId), queryFn: () => get<ProviderRequestView[]>(`${PP}/providers/${providerId}/requests`) });
export const useProviderLogins = (providerId: string, enabled: boolean) =>
  useQuery({ queryKey: portalLoginsKey(providerId), queryFn: () => get<ProviderLoginView[]>(`${PP}/providers/${providerId}/logins`), enabled });
