/** Round-three onboarding (docs/adr/0042): queries and mutations for /api/onboarding and /api/portal/onboarding. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ConfirmDetailsInput,
  DetailsStatusRow,
  FirstWeekView,
  InviteSendInput,
  InviteSendResult,
  InviteStatusRow,
  MyDetails,
  NewChiefInput,
  NewHireInput,
  OnboardingRunView,
  OnboardingStepKey,
  ScribeOnboardingView,
} from "@scribe-ops/shared";
import { ApiError, api, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

/** Refetch everything that shows onboarding state. */
function useRefresh() {
  const qc = useQueryClient();
  return () => {
    for (const e of ["scribe", "onboarding", "team", "shift", "saved_view", "task_rule"]) void qc.invalidateQueries({ queryKey: [e] });
  };
}

export const onboardingError = (e: unknown) => {
  if (e instanceof ApiError) {
    const b = e.body as { message?: string; error?: string } | null;
    if (b?.message) return b.message;
    if (b?.error === "duplicate_work_email") return "A scribe already signs in with that work email.";
  }
  return "Something went wrong. Try again.";
};

export const useRuns = (kind: "new_hire" | "new_chief") =>
  useQuery({ queryKey: liveKey("onboarding", "runs", kind), queryFn: () => get<OnboardingRunView[]>(`/api/onboarding/runs?kind=${kind}`) });

export function useNewHire() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (input: NewHireInput) => post<OnboardingRunView>("/api/onboarding/new-hire", input), onSuccess: refresh });
}

export function useNewChief() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (input: NewChiefInput) => post<OnboardingRunView>("/api/onboarding/new-chief", input), onSuccess: refresh });
}

export function useRetryStep() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ runId, step }: { runId: string; step: OnboardingStepKey }) => post<OnboardingRunView>(`/api/onboarding/runs/${runId}/retry/${step}`),
    onSuccess: refresh,
  });
}

export const useInvites = (divisionId: string) =>
  useQuery({ queryKey: liveKey("scribe", "invites", divisionId), queryFn: () => get<InviteStatusRow[]>(`/api/onboarding/invites${divisionId ? `?divisionId=${divisionId}` : ""}`) });

export function useSendInvites() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (input: InviteSendInput) => post<InviteSendResult & { remaining: number }>("/api/onboarding/invites/send", input), onSuccess: refresh });
}

export const useDetailsStatus = (divisionId: string) =>
  useQuery({ queryKey: liveKey("scribe", "details", divisionId), queryFn: () => get<DetailsStatusRow[]>(`/api/onboarding/details${divisionId ? `?divisionId=${divisionId}` : ""}`) });

export const useScribeOnboarding = (scribeId: string) =>
  useQuery({ queryKey: liveKey("scribe", "onboarding", scribeId), queryFn: () => get<ScribeOnboardingView>(`/api/onboarding/scribes/${scribeId}`) });

export function useStartFirstWeek(scribeId: string) {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (pathId?: string) => post<FirstWeekView>(`/api/onboarding/scribes/${scribeId}/first-week`, pathId ? { pathId } : {}), onSuccess: refresh });
}

/** A manager ticks (or unticks) any of a Scribe's training steps (docs/adr/0057). */
export function useTickStepFor(scribeId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (v: { item: string; done: boolean }) => api<FirstWeekView>(`/api/onboarding/scribes/${scribeId}/first-week`, { method: "PUT", body: JSON.stringify(v) }),
    onSuccess: refresh,
  });
}

// ---- Portal ----------------------------------------------------------------

export const useMyFirstWeek = () => useQuery({ queryKey: liveKey("scribe", "first-week"), queryFn: () => get<FirstWeekView | null>("/api/portal/onboarding/first-week") });

export function useTickFirstWeek() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { item: string; done: boolean }) => api<FirstWeekView>("/api/portal/onboarding/first-week", { method: "PUT", body: JSON.stringify(v) }),
    // Tick at once; the answer from the API (or the refetch after an error) settles it.
    onMutate: (v) => {
      const key = liveKey("scribe", "first-week");
      const cur = qc.getQueryData<FirstWeekView | null>(key);
      if (!cur) return;
      const items = cur.items.map((i) => (i.key === v.item ? { ...i, done: v.done || i.auto, doneAt: v.done ? new Date().toISOString() : null } : i));
      const worker = items.filter((i) => i.who === "worker");
      qc.setQueryData(key, { ...cur, items, done: items.filter((i) => i.done).length, worker: { done: worker.filter((i) => i.done).length, total: worker.length } });
    },
    onSuccess: (data) => qc.setQueryData(liveKey("scribe", "first-week"), data),
    onError: () => void qc.invalidateQueries({ queryKey: liveKey("scribe", "first-week") }),
  });
}

export const useMyDetails = () => useQuery({ queryKey: liveKey("scribe", "my-details"), queryFn: () => get<MyDetails>("/api/portal/onboarding/details") });

export function useConfirmDetails() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ConfirmDetailsInput) => post<MyDetails>("/api/portal/onboarding/details/confirm", input),
    onSuccess: (data) => {
      qc.setQueryData(liveKey("scribe", "my-details"), data);
      void qc.invalidateQueries({ queryKey: ["scribe"] });
    },
  });
}

/** Tells Roster once per device that the portal runs installed (first-week checklist and invite status). */
export function reportInstalled() {
  const installed = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (!installed) return;
  try {
    if (localStorage.getItem("roster.portal.installed-reported")) return;
    localStorage.setItem("roster.portal.installed-reported", new Date().toISOString());
  } catch {
    /* storage blocked: report anyway, the API keeps the first time only */
  }
  void post("/api/portal/onboarding/installed").catch(() => undefined);
}
