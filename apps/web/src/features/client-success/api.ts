/**
 * Data hooks for the Senior Account Manager tools (ideas round three, workstream 4,
 * docs/adr/0045). API: apps/api/src/routes/client-success.ts. Every write refetches the
 * overview and the client's page; live "site" events refetch them on other devices too.
 */
import { useQuery } from "@tanstack/react-query";
import type { ClientSuccessDetail, ClientsHealthOverview } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const CS = "/api/client-success";
export const OVERVIEW_KEY = liveKey("site", "client-success");
export const detailKey = (id: string) => liveKey("site", "client-success", id);
/** Everything a client-success write can change. */
export const csKeys = (id: string): unknown[][] => [[...OVERVIEW_KEY], [...detailKey(id)], [...liveKey("task")]];

export const useClientsHealth = () => useQuery({ queryKey: OVERVIEW_KEY, queryFn: () => get<ClientsHealthOverview>(`${CS}/overview`) });
export const useClientSuccess = (id: string) => useQuery({ queryKey: detailKey(id), queryFn: () => get<ClientSuccessDetail>(`${CS}/clients/${id}`) });
