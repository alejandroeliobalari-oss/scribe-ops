/** Data hooks for the calendar upgrades (workstream 3): closures, publishing, presets, saved filters. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ClosureView, PublishingState, SavedView, ShiftPresetView } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export function useClosures(from?: string, to?: string) {
  const qs = from && to ? `?from=${from}&to=${to}` : "";
  return useQuery({ queryKey: liveKey("closure", from, to), queryFn: () => get<ClosureView[]>(`/api/calendar/closures${qs}`), placeholderData: (p) => p });
}

export function usePublishing() {
  return useQuery({ queryKey: liveKey("schedule_settings", "publishing"), queryFn: () => get<PublishingState>("/api/calendar/publishing") });
}

export function usePresets() {
  return useQuery({ queryKey: liveKey("shift_preset"), queryFn: () => get<ShiftPresetView[]>("/api/calendar/presets"), staleTime: 60_000 });
}

export function useSavedViews() {
  return useQuery({ queryKey: liveKey("saved_view"), queryFn: () => get<SavedView[]>("/api/calendar/views") });
}

/** Refetch shifts right away after an edit (live sync also does, a moment later). */
export function useRefreshShifts() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ["shift"] });
}
