/** Time off, attendance and payroll round two: API hooks (workstream 4, docs/adr/0028). */
import { useQuery } from "@tanstack/react-query";
import type { AttendancePolicy, CloseChecklist, MissingPunch, PayHoliday, ScribePoints, TimeOffPlanning, TimeOffReasonRow } from "@scribe-ops/shared";
import { api, get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

export const useAttendancePolicy = () => useQuery({ queryKey: liveKey("time_card", "attendance-policy"), queryFn: () => get<AttendancePolicy>("/api/payroll/policy") });
export const usePayHolidays = (year: number) =>
  useQuery({ queryKey: liveKey("time_card", "pay-holidays", year), queryFn: () => get<PayHoliday[]>(`/api/payroll/holidays?year=${year}`) });
export const usePoints = () =>
  useQuery({ queryKey: liveKey("shift", "attendance-points"), queryFn: () => get<{ enabled: boolean; policy: AttendancePolicy; scribes: ScribePoints[] }>("/api/payroll/points") });
export const useCloseChecklist = (date: string) =>
  useQuery({
    queryKey: liveKey("time_card", "pay-close", date),
    queryFn: () => get<CloseChecklist & { punches: MissingPunch[] }>(`/api/payroll/close${date ? `?date=${date}` : ""}`),
  });
export const useTimeOffPlanning = () => useQuery({ queryKey: liveKey("time_off", "planning"), queryFn: () => get<TimeOffPlanning>("/api/time-off/planning") });
export const useTimeOffReasons = (from: string, to: string, enabled: boolean) =>
  useQuery({ queryKey: liveKey("time_off", "reasons", from, to), queryFn: () => get<TimeOffReasonRow[]>(`/api/time-off/reasons?from=${from}&to=${to}`), enabled });
