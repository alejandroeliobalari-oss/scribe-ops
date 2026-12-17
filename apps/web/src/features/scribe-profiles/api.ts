/** Scribe profiles and Scribe Change Requests (docs/adr/0023): queries and mutations for the admin app. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { canEditScribe, type ScribeChangeRequestInput, type ScribeChangeRequestView, type ScribeProfileView } from "@scribe-ops/shared";
import { del, get, post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useFlag } from "@/lib/flags";
import { liveKey } from "@/lib/live";

const base = "/api/scribe-profiles";
export type Box = "inbox" | "sent" | "all";

export const useScribeProfile = (id: string | undefined) =>
  useQuery({ queryKey: liveKey("scribe", "profile", id), queryFn: () => get<ScribeProfileView>(`${base}/${id}`), enabled: !!id });

export function useChangeRequests(box: Box, opts: { scribeId?: string; enabled?: boolean } = {}) {
  const on = useFlag("scribe_profiles");
  const qs = new URLSearchParams({ box });
  if (opts.scribeId) qs.set("scribeId", opts.scribeId);
  return useQuery({
    queryKey: liveKey("scribe_change", box, opts.scribeId ?? null),
    queryFn: () => get<ScribeChangeRequestView[]>(`${base}/change-requests?${qs}`),
    enabled: on && opts.enabled !== false,
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["scribe_change"] });
    void qc.invalidateQueries({ queryKey: ["scribe"] });
  };
}

export function useSendChangeRequest() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (body: ScribeChangeRequestInput) => post<ScribeChangeRequestView>(`${base}/change-requests`, body), onSuccess: refresh });
}

export function useDecideChangeRequest() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, approve, note }: { id: string; approve: boolean; note: string }) =>
      post<ScribeChangeRequestView>(`${base}/change-requests/${id}/${approve ? "approve" : "decline"}`, { note }),
    onSuccess: refresh,
  });
}

export function useWithdrawChangeRequest() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: string) => del(`${base}/change-requests/${id}`), onSuccess: refresh });
}

/**
 * Whether the signed-in manager edits this Scribe directly. Senior roles: always. With the
 * scribe_profiles flag on, a Chief Scribe edits the Scribes of their own Home Division.
 * The API checks the same rule.
 */
export function useCanEditScribe(): (scribeDivisionId: string | null | undefined) => boolean {
  const me = useMe();
  const on = useFlag("scribe_profiles");
  const senior = me.permissions.includes("edit_directory");
  return (divisionId) => senior || (on && canEditScribe(me.role, me.divisionIds, divisionId ?? null));
}
