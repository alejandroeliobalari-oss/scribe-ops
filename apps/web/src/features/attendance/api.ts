/** Attendance, people and provider tools: API hooks (workstream 7, docs/adr/0018). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AttendanceRow,
  AttendanceSettings,
  FreeClockView,
  OffboardingView,
  OnboardingCard,
  OvertimeApprovalView,
  PortalClock,
  ProviderToolsView,
  ReliabilityRow,
  RequirementDueRow,
  RequirementType,
  RetentionRow,
  ScribePeopleView,
  TimeCode,
  Timesheet,
  TraineeView,
  TrainingShiftView,
} from "@scribe-ops/shared";
import { get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

// Attendance rows change with Shifts (clock taps broadcast as shift updates).
export const useAttendance = (from: string, to: string) =>
  useQuery({ queryKey: liveKey("shift", "attendance", from, to), queryFn: () => get<AttendanceRow[]>(`/api/attendance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`) });
export const useReliability = (from: string, to: string) =>
  useQuery({ queryKey: liveKey("shift", "reliability", from, to), queryFn: () => get<ReliabilityRow[]>(`/api/attendance/reliability?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`) });
export const useTimesheet = (start?: string, end?: string) =>
  useQuery({
    queryKey: liveKey("shift", "timesheet", start ?? "", end ?? ""),
    queryFn: () => get<Timesheet>(`/api/attendance/timesheet${start && end ? `?start=${start}&end=${end}` : ""}`),
  });
export const useFreeClocks = () => useQuery({ queryKey: liveKey("shift", "free-clocks"), queryFn: () => get<FreeClockView[]>("/api/attendance/free") });
export const useOvertime = (enabled = true) =>
  useQuery({ queryKey: liveKey("shift", "overtime"), queryFn: () => get<OvertimeApprovalView[]>("/api/attendance/overtime"), enabled });
export const useAttendanceSettings = () => useQuery({ queryKey: liveKey("schedule_settings", "attendance"), queryFn: () => get<AttendanceSettings>("/api/attendance/settings") });
export const useTimeCodes = () => useQuery({ queryKey: liveKey("schedule_settings", "time-codes"), queryFn: () => get<TimeCode[]>("/api/attendance/time-codes") });

export const usePortalClock = (enabled: boolean) =>
  useQuery({ queryKey: liveKey("shift", "portal-clock"), queryFn: () => get<PortalClock>("/api/portal/clock"), enabled, refetchInterval: 60_000 });

// People
export const useScribePeople = (id: string | null) =>
  useQuery({ queryKey: liveKey("scribe", "people", id), queryFn: () => get<ScribePeopleView>(`/api/people/scribes/${id}`), enabled: !!id });
export const useOnboarding = () => useQuery({ queryKey: liveKey("scribe", "onboarding"), queryFn: () => get<OnboardingCard[]>("/api/people/onboarding") });
export const useRequirements = () =>
  useQuery({ queryKey: liveKey("scribe", "requirements"), queryFn: () => get<{ types: RequirementType[]; due: RequirementDueRow[] }>("/api/people/requirements") });
export const useOffboarding = () => useQuery({ queryKey: liveKey("scribe", "offboarding"), queryFn: () => get<OffboardingView[]>("/api/people/offboarding") });
export const useRetention = () => useQuery({ queryKey: liveKey("scribe", "retention"), queryFn: () => get<RetentionRow[]>("/api/people/retention") });
export const useTraining = () =>
  useQuery({ queryKey: liveKey("shift", "training"), queryFn: () => get<{ trainees: TraineeView[]; shifts: TrainingShiftView[] }>("/api/people/training") });
export interface TrainerShift {
  id: string;
  startsAt: string;
  endsAt: string;
  providerName: string;
  siteName: string;
  timezone: string;
}
export const useTrainerShifts = (trainerId: string) =>
  useQuery({ queryKey: liveKey("shift", "trainer", trainerId), queryFn: () => get<TrainerShift[]>(`/api/people/training/trainer-shifts?trainerId=${trainerId}`), enabled: !!trainerId });

// Providers
export const useProviderTools = (id: string | null) =>
  useQuery({ queryKey: liveKey("provider", "tools", id), queryFn: () => get<ProviderToolsView>(`/api/provider-tools/${id}`), enabled: !!id });

/** A mutation that refreshes the given live entities when done. */
export function useAct<I, O = unknown>(fn: (input: I) => Promise<O>, entities: string[] = ["shift", "scribe", "provider"]) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => Promise.all(entities.map((k) => qc.invalidateQueries({ queryKey: [k] }))) });
}

export { post };
