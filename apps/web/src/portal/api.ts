/** Scribe portal: queries and mutations for /api/portal (docs/adr/0009). */
import { patientInfoMessage } from "@/lib/patient-info";
import { useMutation as useMutationBase, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  Blackout,
  KudosView,
  PortalHours,
  PortalDirectoryEntry,
  PortalOnFile,
  PortalPickups,
  PortalProfile,
  PortalProfileInput,
  PortalShift,
  PrepCard,
  RecurringUnavailability,
  RecurringUnavailabilityInput,
  ReliabilityStats,
  ScribePreferences,
  TimeOffImpact,
  TimeOffInput,
  TimeOffView,
  TrainingProgress,
} from "@scribe-ops/shared";
import { API_URL, ApiError, api, del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { useMe } from "@/lib/auth";
import { markFirstAction } from "./prompts";

const base = "/api/portal";

// Keys start with the entity whose live events refetch them (see lib/live.ts).
// The schedule works offline (MOB2, PRT19): the service worker answers from its cache, and the
// last schedule is kept on this device per person, so it opens with no signal at all. The app's
// saved query cache (lib/query-persist, W3) does the same for every page; this is the fallback.
const SAVED = "roster.portal.schedule.";
function savedSchedule(userId: string): { at: number; data: PortalShift[] } | undefined {
  try {
    const raw = localStorage.getItem(SAVED + userId);
    return raw ? (JSON.parse(raw) as { at: number; data: PortalShift[] }) : undefined;
  } catch {
    return undefined;
  }
}
export const useMySchedule = () => {
  const { userId } = useMe();
  const saved = savedSchedule(userId);
  return useQuery({
    queryKey: liveKey("shift", "portal-mine"),
    queryFn: async () => {
      const data = await get<PortalShift[]>(`${base}/shifts`);
      try {
        localStorage.setItem(SAVED + userId, JSON.stringify({ at: Date.now(), data }));
      } catch {
        /* storage full or blocked */
      }
      return data;
    },
    networkMode: "offlineFirst",
    initialData: saved?.data,
    initialDataUpdatedAt: saved?.at,
  });
};
export const useMyTimeOff = () => useQuery({ queryKey: liveKey("time_off", "portal-mine"), queryFn: () => get<TimeOffView[]>(`${base}/time-off`) });
export const usePickups = () => useQuery({ queryKey: liveKey("shift", "portal-pickups"), queryFn: () => get<PortalPickups>(`${base}/pickups`) });

export const usePrep = () => useQuery({ queryKey: liveKey("shift", "portal-prep"), queryFn: () => get<PrepCard | null>(`${base}/prep`), networkMode: "offlineFirst" });
export const useHours = () => useQuery({ queryKey: liveKey("shift", "portal-hours"), queryFn: () => get<PortalHours>(`${base}/hours`), networkMode: "offlineFirst" });
export const useTraining = () => useQuery({ queryKey: liveKey("scribe", "portal-training"), queryFn: () => get<TrainingProgress>(`${base}/training`) });
export const useProfile = () => useQuery({ queryKey: liveKey("scribe", "portal-profile"), queryFn: () => get<PortalProfile>(`${base}/profile`) });
export const useStats = () => useQuery({ queryKey: liveKey("shift", "portal-stats"), queryFn: () => get<ReliabilityStats>(`${base}/stats`) });
export const useKudos = () => useQuery({ queryKey: liveKey("scribe", "portal-kudos"), queryFn: () => get<KudosView[]>(`${base}/kudos`) });
export const usePortalDirectory = () => useQuery({ queryKey: liveKey("scribe", "portal-directory"), queryFn: () => get<PortalDirectoryEntry[]>(`${base}/directory`) });
export const useOnFile = () => useQuery({ queryKey: liveKey("scribe", "portal-on-file"), queryFn: () => get<PortalOnFile>(`${base}/on-file`) });
export const usePortalSites = () => useQuery({ queryKey: liveKey("site", "portal-sites"), queryFn: () => get<{ id: string; name: string }[]>(`${base}/sites`) });
export const useUnavailability = () =>
  useQuery({ queryKey: liveKey("time_off", "portal-unavailability"), queryFn: () => get<RecurringUnavailability[]>(`${base}/unavailability`) });
export const useTimeOffRules = () =>
  useQuery({
    queryKey: liveKey("time_off", "portal-rules"),
    queryFn: () => get<{ advanceNoticeMonths: number; callOutDays: number; blackouts: Blackout[]; leaveSteps?: string }>(`${base}/time-off/rules`),
    staleTime: 5 * 60_000,
  });
/** What a request for these days would do (OFF1). */
export const useTimeOffPreview = (
  startDate: string,
  endDate: string,
  enabled: boolean,
  extra: { startTime?: string | null; endTime?: string | null; leave?: boolean } = {},
) =>
  useQuery({
    queryKey: liveKey("shift", "portal-time-off-preview", startDate, endDate, extra.startTime ?? "", extra.endTime ?? "", !!extra.leave),
    queryFn: () => post<TimeOffImpact>(`${base}/time-off/preview`, { startDate, endDate, ...extra }),
    enabled,
    staleTime: 30_000,
  });

/** Opens a preference document of a Provider I work with (POR2). */
export async function openDocument(id: string): Promise<void> {
  const res = await fetch(`${API_URL}${base}/documents/${id}`, { credentials: "include" });
  if (!res.ok) throw new ApiError(res.status, null);
  const url = URL.createObjectURL(await res.blob());
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function useProfileActions() {
  const qc = useQueryClient();
  const done = () => Promise.all(["scribe", "time_off"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  return {
    profile: useMutationBase({ mutationFn: (v: PortalProfileInput) => patch<PortalProfile>(`${base}/profile`, v), onSettled: done }),
    preferences: useMutationBase({ mutationFn: (v: ScribePreferences) => api<ScribePreferences>(`${base}/preferences`, { method: "PUT", body: JSON.stringify(v) }), onSettled: done }),
    feedOn: useMutationBase({ mutationFn: () => post<{ url: string }>(`${base}/calendar-feed`), onSettled: done }),
    feedOff: useMutationBase({ mutationFn: () => del(`${base}/calendar-feed`), onSettled: done }),
    addUnavailable: useMutationBase({ mutationFn: (v: RecurringUnavailabilityInput) => post(`${base}/unavailability`, v), onSettled: done }),
    removeUnavailable: useMutationBase({ mutationFn: (id: string) => del(`${base}/unavailability/${id}`), onSettled: done }),
  };
}

export function usePortalActions() {
  const qc = useQueryClient();
  const useMutation = <V, R = unknown>(opts: { mutationFn: (v: V) => Promise<R>; first?: boolean }) =>
    useMutationBase({
      mutationFn: opts.mutationFn,
      // PRT18, POR15: the first pickup or request is the moment to offer notifications and install.
      onSuccess: opts.first ? () => markFirstAction() : undefined,
      onSettled: () => Promise.all(["shift", "shift_request", "time_off"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
    });
  return {
    request: useMutation({ mutationFn: (shiftId: string) => post(`${base}/pickups/${shiftId}/request`), first: true }),
    claim: useMutation({ mutationFn: (shiftId: string) => post(`${base}/pickups/${shiftId}/claim`), first: true }),
    withdrawRequest: useMutation({ mutationFn: (requestId: string) => del(`${base}/requests/${requestId}`) }),
    post: useMutation({ mutationFn: (shiftId: string) => post(`${base}/shifts/${shiftId}/post`) }),
    unpost: useMutation({ mutationFn: (shiftId: string) => del(`${base}/shifts/${shiftId}/post`) }),
    timeOff: useMutation({
      mutationFn: (v: TimeOffInput) =>
        post<{ id: string; notice: "advance" | "short" | "call_out" | "leave"; status: "approved" | "finding_coverage" | "awaiting_chief" | "pending_leave"; shiftIds: string[] }>(`${base}/time-off`, v),
   
      first: true,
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
  needs: "This provider needs a scribe with a language or gender that isn't on your record. Ask your Chief Scribe if that's wrong.",
  in_the_past: "Choose today or a later day.",
  end_before_start: "The last day is before the first day.",
  not_a_leave: "A leave of absence is 30 days or more, up to a year.",
  partial_needs_one_day: "Part of a day off is for one day only.",
  bad_times: "Choose a start time before the end time.",
  loa_required: "Time off of 30 days or more is a leave of absence. Send a leave of absence (LOA) request in Workday.",
  overlaps_time_off: "You already asked for time off on some of these days.",
  unknown_shift: "Your shifts changed. Refresh and try again.",
  claim_instead: "This shift just changed. Refresh and try again.",
  not_withdrawable: "This request can't be withdrawn anymore.",
  // Coverage rules (workstream 4)
  already_called_out: "You already called out for that day. Your Chief Scribe has it.",
  do_not_pair: "This provider's shifts go to other scribes. Ask your Chief Scribe if you think that's a mistake.",
  fair_claim_limit: "You've claimed the most bonus shifts anyone can this week, so others get a turn. Shifts in other weeks are still open to you.",
  blackout: "Time off can't be requested on those days (blackout dates). For a sudden absence today or tomorrow, it still goes through.",
  too_many: "That's the most weekly times you can add.",
  // Time card corrections (docs/adr/0018)
  already_sent: "You already sent a correction for this shift.",
  not_started: "This shift hasn't started yet.",
  too_old: "That shift is too long ago to correct here. Ask your Chief Scribe.",
  too_long: "That's more than 18 hours. Check the times; an out time earlier than the in time counts as the next day.",
  break_too_long: "The break is longer than the time worked.",
  // Open shift and coverage tools, round two (docs/adr/0026)
  waitlist_hold: "Scribes on the waitlist have this shift for a little while. Try again soon.",
  part_too_short: "Choose at least 2 hours, and leave at least 30 minutes on either side.",
  part_outside_shift: "Choose hours inside the shift.",
  part_whole_shift: "That's the whole shift. Use Request shift instead.",
  not_now: "You can say you're running late from 3 hours before the shift until it ends.",
};

/** The message for a failed portal call, in English; pass it through t() to show it. */
export function portalError(e: unknown): string | null {
  if (!e) return null;
  const phi = patientInfoMessage(e);
  if (phi) return phi;
  const code = e instanceof ApiError ? (e.body as { error?: string } | null)?.error : undefined;
  return (code && MESSAGES[code]) ?? "That didn't work. Check your connection and try again.";
}

/** Every English error message, so the Spanish file can be checked for gaps. */
export const PORTAL_ERROR_MESSAGES = Object.values(MESSAGES);
