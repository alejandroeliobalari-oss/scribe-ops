import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useToast } from "@/components/toast";

/**
 * MOT1 and MOT10: instant ticks and switches. The screen changes as soon as the person taps; the
 * server catches up. If the save fails, the change is rolled back, and the error toast offers Retry
 * with the same input (nothing the person typed is lost).
 *
 *   const done = useOptimisticMutation({
 *     mutationFn: (v: { id: string; done: boolean }) => api.patch(`/tasks/${v.id}`, v),
 *     queryKey: liveKey("tasks"),
 *     update: (old: Task[] | undefined, v) => old?.map((t) => (t.id === v.id ? { ...t, done: v.done } : t)),
 *     error: "Couldn't save the tick",
 *   });
 *   <Checkbox checked={t.done} onChange={(e) => done.mutate({ id: t.id, done: e.target.checked })} />
 *   <SaveStatus status={done.status} />
 */
export function useOptimisticMutation<TVars, TData = unknown, TCache = unknown>({
  mutationFn,
  queryKey,
  update,
  invalidate,
  success,
  error = "Couldn't save that",
}: {
  mutationFn: (vars: TVars) => Promise<TData>;
  /** The cached query the change shows up in. Omit for retry-only behaviour (no optimistic update). */
  queryKey?: QueryKey;
  /** Returns the cache as it should look after the change. */
  update?: (old: TCache | undefined, vars: TVars) => TCache | undefined;
  /** More queries to refetch once the server answers. */
  invalidate?: QueryKey[];
  /** A toast after success, e.g. "Saved". Leave out for quiet saves (use SaveStatus). */
  success?: string | ((data: TData, vars: TVars) => string);
  /** Start of the error toast; the server's message is added after it. */
  error?: string | ((e: unknown, vars: TVars) => string);
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation<TData, unknown, TVars, { previous?: TCache }>({
    mutationFn,
    onMutate: async (vars) => {
      if (!queryKey || !update) return {};
      await qc.cancelQueries({ queryKey });
      const previous = qc.getQueryData<TCache>(queryKey);
      qc.setQueryData<TCache>(queryKey, (old) => update(old, vars));
      return { previous };
    },
    onError: (e, vars, ctx) => {
      if (queryKey && ctx && "previous" in ctx) qc.setQueryData(queryKey, ctx.previous);
      const head = typeof error === "function" ? error(e, vars) : error;
      toast(`${head}${errorDetail(e)}.`, { tone: "error", action: { label: "Retry", onClick: () => m.mutate(vars) } });
    },
    onSuccess: (data, vars) => {
      if (success) toast(typeof success === "function" ? success(data, vars) : success);
    },
    onSettled: () => {
      if (queryKey) void qc.invalidateQueries({ queryKey });
      for (const k of invalidate ?? []) void qc.invalidateQueries({ queryKey: k });
    },
  });
  return m;
}

/** ". The server said: …" for errors with a message, else a hint about the connection. */
export function errorDetail(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  if (!msg || /failed to fetch|network/i.test(msg)) return ". Check your connection and try again.";
  return `: ${msg.replace(/\.$/, "")}.`;
}
