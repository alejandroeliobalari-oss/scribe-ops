/**
 * The kit's page tabs (kept in the #hash) for People and Attendance, still honouring the older
 * ?tab= links that other pages, approvals and emails send. A ?tab= on arrival becomes the hash.
 */
import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { usePageTab } from "@/components/ui/page-tabs";

export function useSectionTab<T extends string>(values: readonly T[], fallback: T): [T, (v: string) => void] {
  const [params, setParams] = useSearchParams();
  const legacy = params.get("tab");
  const [tab, setTab] = usePageTab(values, (legacy && (values as readonly string[]).includes(legacy) ? legacy : fallback) as T);
  useEffect(() => {
    if (!legacy) return;
    if ((values as readonly string[]).includes(legacy)) setTab(legacy);
    const next = new URLSearchParams(params);
    next.delete("tab");
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legacy]);
  return [tab, setTab];
}
