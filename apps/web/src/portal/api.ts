/** Scribe portal: queries and mutations for /api/portal (docs/adr/0009). */
import { useMutation as useMutationBase, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PortalPickups, PortalShift, TimeOffInput, TimeOffView } from "@scribe-ops/shared";
import { ApiError, del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const base = "/api/portal";

// Keys start with the entity whose live events refetch them (see lib/live.ts).
export const useMySchedule = () => useQuery({ queryKey: liveKey("shift", "portal-mine"), queryFn: () => get<PortalShift[]>(`${base}/shifts`) });
export const useMyTimeOff = () => useQuery({ queryKey: liveKey("time_off", "portal-mine"), queryFn: () => get<TimeOffView[]>(`${base}/time-off`) });
export const usePickups = () => useQuery({ queryKey: liveKey("shift", "portal-pickups"), queryFn: () => get<PortalPickups>(`${base}/pickups`) });

export function usePortalActions() {
  const qc = useQueryClient();
  const useMutation = <V, R = unknown>(opts: { mutationFn: (v: V) => Promise<R> }) =>
    useMutationBase({
      ...opts,
      onSettled: () => Promise.all(["shift", "shift_request", "time_off"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
    });
  return {
    request: useMutation({ mutationFn: (shiftId: string) => post(`${base}/pickups/${shiftId}/request`) }),
    claim: useMutation({ mutationFn: (shiftId: string) => post(`${base}/pickups/${shiftId}/claim`) }),
    withdrawRequest: useMutation({ mutationFn: (requestId: string) => del(`${base}/requests/${requestId}`) }),
    post: useMutation({ mutationFn: (shiftId: string) => post(`${base}/shifts/${shiftId}/post`) }),
    unpost: useMutation({ mutationFn: (shiftId: string) => del(`${base}/shifts/${shiftId}/post`) }),
    timeOff: useMutation({
      mutationFn: (v: TimeOffInput) =>
        post<{ id: string; notice: "advance" | "short"; status: "approved" | "finding_coverage"; shiftIds: string[] }>(`${base}/time-off`, v),
    }),
    withdrawTimeOff: useMutation({ mutationFn: (id: string) => del(`${base}/time-off/${id}`) }),
  };
}

const MESSAGES: Record<string, string> = {
  already_filled: "Someone else got this shift first.",
  not_open: "This shift isn't up for grabs anymore.",
  wrong_fill_mode: "This shift just changed. Refresh and try again.",
  in_training: "You can pick up shifts once you start solo.",
  on_probation: "You can't pick up shifts right now. Talk to your admin.",
  not_your_shift: "This shift isn't yours anymore.",
  shift_over: "This shift has already ended.",
  not_found: "Not found. It may have been removed.",
  conflict: "This overlaps another shift you're on.",
  in_the_past: "Pick today or a later day.",
  end_before_start: "The last day is before the first day.",
  loa_required: "Time off of 30 days or more is a leave of absence. Please complete a LOA request in Workday.",
  overlaps_time_off: "You already asked for time off on some of these days.",
  unknown_shift: "Your shifts changed. Refresh and try again.",
  claim_instead: "This shift just changed. Refresh and try again.",
  not_withdrawable: "This request can't be withdrawn anymore.",
  // Coverage rules (workstream 4)
  do_not_pair: "This provider's shifts go to other scribes. Ask your chief scribe if you think that's a mistake.",
  fair_claim_limit: "You've claimed the most bonus shifts anyone can this week, so others get a turn. Shifts in other weeks are still open to you.",
};

export function portalError(e: unknown): string | null {
  if (!e) return null;
  const code = e instanceof ApiError ? (e.body as { error?: string } | null)?.error : undefined;
  return (code && MESSAGES[code]) ?? "Something went wrong. Try again.";
}
