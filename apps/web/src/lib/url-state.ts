/**
 * Filters kept in the address, so a view can be shared and survives a refresh. Tabs use
 * usePageTab (the #hash); these use ?key=value and leave the hash and other keys alone.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";

/** One value from the address right now, or undefined. */
export const urlParam = (key: string) => new URLSearchParams(window.location.search).get(key) ?? undefined;

/** The search string after setting some keys; an empty or missing value removes its key. */
export function withParams(search: string, values: Record<string, string | undefined | null>) {
  const next = new URLSearchParams(search);
  for (const [k, v] of Object.entries(values)) v ? next.set(k, v) : next.delete(k);
  return next.toString();
}

function useSetParams() {
  const navigate = useNavigate();
  return useCallback(
    (values: Record<string, string | undefined | null>) => {
      const search = withParams(window.location.search, values);
      void navigate({ search, hash: window.location.hash }, { replace: true, preventScrollReset: true });
    },
    [navigate],
  );
}

/** Like useState for one text value or choice. The fallback leaves the address clean. */
export function useUrlState<T extends string>(key: string, fallback: T, values?: readonly T[]): [T, (v: T) => void] {
  const [params] = useSearchParams();
  const set = useSetParams();
  const inUrl = params.get(key);
  const valid = (raw: string | null | undefined) => (raw && (!values || (values as readonly string[]).includes(raw)) ? (raw as T) : fallback);
  // A local copy: the address updates in a transition, and a control must answer at once.
  const [value, setValue] = useState<T>(() => valid(urlParam(key)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setValue(valid(inUrl)), [inUrl]);
  const pick = (v: T) => {
    setValue(v);
    set({ [key]: v === fallback ? undefined : v });
  };
  return [value, pick];
}

/** Writes filters held in ordinary state to the address when they change. Read them back with urlParam. */
export function useSyncUrl(values: Record<string, string | undefined | null>) {
  const set = useSetParams();
  const now = JSON.stringify(values);
  const last = useRef(now);
  useEffect(() => {
    if (last.current === now) return;
    last.current = now;
    set(values);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);
}
