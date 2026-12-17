/** Workstream 8: reports, forecast, report settings and AI insights. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BriefingPreview, CoverageForecast, ReportSettings, ReportsSummary, RoiSummary, ScribeSummary, UnfilledRisk } from "@scribe-ops/shared";
import { api, get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const useReports = (range: { from: string; to: string }, enabled = true) =>
  useQuery({
    queryKey: liveKey("shift", "reports", range),
    queryFn: () => get<ReportsSummary>(`/api/metrics/reports?from=${range.from}&to=${range.to}`),
    placeholderData: (prev) => prev,
    enabled,
  });

export const useRoi = (enabled = true) => useQuery({ queryKey: ["roi"], queryFn: () => get<RoiSummary>("/api/metrics/roi"), enabled });

export const useForecast = (enabled = true) =>
  useQuery({ queryKey: liveKey("shift", "forecast"), queryFn: () => get<CoverageForecast>("/api/metrics/forecast?weeks=8"), enabled });

export const useUnfilledRisk = (enabled = true) =>
  useQuery({ queryKey: liveKey("shift", "unfilled-risk"), queryFn: () => get<UnfilledRisk[]>("/api/metrics/unfilled-risk?days=21"), enabled });

export const useReportSettings = () => useQuery({ queryKey: ["report_settings"], queryFn: () => get<ReportSettings>("/api/metrics/report-settings") });

export function useSaveReportSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: ReportSettings) => api<ReportSettings>("/api/metrics/report-settings", { method: "PUT", body: JSON.stringify(v) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["report_settings"] }),
  });
}

export const fetchBriefingPreview = () => get<BriefingPreview>("/api/insights/briefing/preview");
export const fetchMonthlyPreview = () => get<BriefingPreview>("/api/insights/monthly/preview");
export const fetchScribeSummary = (id: string) => get<ScribeSummary>(`/api/insights/scribes/${encodeURIComponent(id)}/summary`);
