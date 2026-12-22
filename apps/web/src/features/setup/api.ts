/** First-run setup (docs/adr/0072): /api/setup. */
import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SetupStepId, SetupStepState, SetupView } from "@scribe-ops/shared";
import { api, get } from "@/lib/api";
import { liveKey } from "@/lib/live";

const put = (path: string, body: unknown) => api<SetupView | null>(path, { method: "PUT", body: JSON.stringify(body) });
const KEY = liveKey("setup");

/** Steps are read from the company's own data, so the list is asked for again on every visit. */
export const useSetup = (enabled = true) => useQuery({ enabled, queryKey: KEY, queryFn: () => get<SetupView | null>("/api/setup"), refetchOnMount: "always" });

/** "3 of 8 done, 1 skipped" */
export function setupProgressText(v: SetupView): string {
  const skipped = v.steps.filter((s) => s.state === "skipped").length;
  return `${v.done - skipped} of ${v.total} done${skipped ? `, ${skipped} skipped` : ""}`;
}

export function useSetupActions() {
  const qc = useQueryClient();
  const onSuccess = (v: SetupView | null) => qc.setQueryData(KEY, v);
  return {
    mark: useMutation({ mutationFn: (v: { step: SetupStepId; state: SetupStepState }) => put(`/api/setup/steps/${v.step}`, { state: v.state }), onSuccess }),
    finish: useMutation({
      mutationFn: (finished: boolean) => put("/api/setup/finished", { finished }),
      onSuccess: (v) => {
        onSuccess(v);
        // /api/me says whether to show setup at all.
        return qc.invalidateQueries({ queryKey: ["me"] });
      },
    }),
  };
}

/** Lists whose changes can tick a step. */
const TICKS = new Set(["site", "scribe", "team", "division", "words", "google"]);

/** Asks again soon after one of those lists changes, so the strip ticks while the person works. */
export function useSetupFollowsWork() {
  const qc = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = qc.getQueryCache().subscribe((e) => {
      if (e.type !== "updated" || e.action.type !== "success" || !TICKS.has(String(e.query.queryKey[0]))) return;
      clearTimeout(timer);
      timer = setTimeout(() => void qc.invalidateQueries({ queryKey: KEY }), 400);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [qc]);
}
