/** People, training and quality, round two (workstream 5, docs/adr/0029): API hooks. */
import { useQuery } from "@tanstack/react-query";
import type {
  ChartAuditView,
  CleanupPreview,
  CoachingGoalView,
  CohortRow,
  HiringDivision,
  PeopleSettings,
  ProviderRatingView,
  QualityRow,
  QualitySummary,
  SignoffView,
  SkillsMatrix,
  TraineeSignoffSummary,
  TrainerView,
} from "@scribe-ops/shared";
import { api, get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

export const usePeopleSettings = () => useQuery({ queryKey: liveKey("scribe", "people-settings"), queryFn: () => get<PeopleSettings>("/api/talent/settings") });
export const useHiring = (weeks: number) =>
  useQuery({ queryKey: liveKey("shift", "hiring", weeks), queryFn: () => get<{ settings: PeopleSettings; divisions: HiringDivision[] }>(`/api/talent/hiring?weeks=${weeks}`) });
export const useCohorts = () =>
  useQuery({ queryKey: liveKey("scribe", "cohorts"), queryFn: () => get<{ byMonth: CohortRow[]; byTrainer: CohortRow[]; bySite: CohortRow[] }>("/api/talent/cohorts") });
export const useQuality = () => useQuery({ queryKey: liveKey("scribe", "quality"), queryFn: () => get<{ settings: PeopleSettings; rows: QualityRow[] }>("/api/talent/quality") });
export const useScribeQuality = (id: string) =>
  useQuery({
    queryKey: liveKey("scribe", "quality", id),
    queryFn: () => get<{ settings: PeopleSettings; audits: ChartAuditView[]; ratings: ProviderRatingView[]; summary: QualitySummary }>(`/api/talent/scribes/${id}/quality`),
  });
export const useSignoffs = (traineeId?: string) =>
  useQuery({ queryKey: liveKey("shift", "signoffs", traineeId ?? ""), queryFn: () => get<SignoffView[]>(`/api/talent/signoffs${traineeId ? `?traineeId=${traineeId}` : ""}`) });
export const useTraineeSignoffs = () => useQuery({ queryKey: liveKey("shift", "trainee-signoffs"), queryFn: () => get<TraineeSignoffSummary[]>("/api/talent/trainees") });
export type TrainerRow = TrainerView & { traineeIds: string[] };
export const useTrainers = () => useQuery({ queryKey: liveKey("scribe", "trainers"), queryFn: () => get<TrainerRow[]>("/api/talent/trainers") });
export const useMatrix = (kind: "sites" | "providers", divisionId: string) =>
  useQuery({ queryKey: liveKey("shift", "matrix", kind, divisionId), queryFn: () => get<SkillsMatrix>(`/api/talent/matrix?kind=${kind}${divisionId ? `&divisionId=${divisionId}` : ""}`) });
export const useCoaching = (o: { scribeId?: string; open?: boolean }) =>
  useQuery({
    queryKey: liveKey("scribe", "coaching", o.scribeId ?? "", !!o.open),
    queryFn: () => get<CoachingGoalView[]>(`/api/talent/coaching?${new URLSearchParams({ ...(o.scribeId ? { scribeId: o.scribeId } : {}), ...(o.open ? { open: "1" } : {}) })}`),
  });
export const useCleanup = (enabled = true) => useQuery({ queryKey: liveKey("scribe", "cleanup"), queryFn: () => get<CleanupPreview>("/api/talent/cleanup"), enabled });

/** Scores print as "92%" or "4 / 5". */
export const fmtScore = (n: number | null, scale: PeopleSettings["qualityScale"]) => (n == null ? "–" : scale === "percent" ? `${Math.round(n * 10) / 10}%` : `${Math.round(n * 10) / 10} / 5`);
