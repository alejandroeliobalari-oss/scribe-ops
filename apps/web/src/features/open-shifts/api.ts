/** Owned by workstream: Open shifts, requests and WhatsApp. Queries and mutations for /api/open-shifts. */
import { useMutation as useMutationBase, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DropRequestView, FillMode, OpenShiftView, ShiftRequestView } from "@scribe-ops/shared";
import { ApiError, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const base = "/api/open-shifts";

// Each key starts with the entity whose live events refetch it (see lib/live.ts).
export const useOpenShifts = () =>
  useQuery({ queryKey: liveKey("shift", "open-shifts"), queryFn: () => get<OpenShiftView[]>(base) });

export const useShiftRequests = (enabled = true) =>
  useQuery({ queryKey: liveKey("shift_request", "pending"), queryFn: () => get<ShiftRequestView[]>(`${base}/requests`), enabled });

export const useDropRequests = () =>
  useQuery({ queryKey: liveKey("drop_request", "list"), queryFn: () => get<DropRequestView[]>(`${base}/drops`) });

/**
 * Every mutation also refetches this module's lists when it settles, so the screen
 * updates at once even before (or without) the live event arriving.
 */
export function useOpenShiftActions() {
  const qc = useQueryClient();
  const useMutation = <V, R = unknown>(opts: { mutationFn: (v: V) => Promise<R> }) =>
    useMutationBase({
      ...opts,
      onSettled: () =>
        Promise.all(["shift", "shift_request", "drop_request"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
    });
  return {
    setFillMode: useMutation({ mutationFn: (v: { id: string; fillMode: FillMode }) => patch(`${base}/${v.id}/fill-mode`, { fillMode: v.fillMode }) }),
    setPerks: useMutation({
      mutationFn: (v: { shiftId: string; incentiveCents: number | null; incentiveNote: string | null; precharted: boolean }) =>
        patch(`/api/shifts/${v.shiftId}`, { incentiveCents: v.incentiveCents, incentiveNote: v.incentiveNote, precharted: v.precharted }),
    }),
    assign: useMutation({ mutationFn: (v: { shiftId: string; scribeId: string }) => patch(`/api/shifts/${v.shiftId}`, { scribeId: v.scribeId }) }),
    approveRequest: useMutation({ mutationFn: (requestId: string) => post(`${base}/requests/${requestId}/approve`) }),
    denyRequest: useMutation({ mutationFn: (requestId: string) => post(`${base}/requests/${requestId}/deny`) }),
    approveDrop: useMutation({ mutationFn: (dropId: string) => post(`${base}/drops/${dropId}/approve`) }),
    denyDrop: useMutation({ mutationFn: (dropId: string) => post(`${base}/drops/${dropId}/deny`) }),
    logAnnouncement: useMutation({ mutationFn: (shiftIds: string[]) => post(`${base}/announcements`, { shiftIds }) }),
  };
}

const MESSAGES: Record<string, string> = {
  already_filled: "Someone else got this shift first.",
  not_open: "This shift is no longer open.",
  no_longer_assigned: "The scribe no longer holds this shift, so the drop request was closed.",
  not_pending: "Already handled.",
  not_found: "Not found. It may have been removed.",
};

export function errorMessage(e: unknown): string | null {
  if (!e) return null;
  if (e instanceof ApiError) {
    const code = (e.body as { error?: string } | null)?.error;
    return (code && MESSAGES[code]) ?? "That didn't work. Check your connection and try again.";
  }
  return "That didn't work. Check your connection and try again.";
}
