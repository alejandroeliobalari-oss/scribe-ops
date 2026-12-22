/**
 * Start from a saved copy (PRF3): the query cache is kept in this browser, so Roster opens with
 * the last data at once and refreshes it when the network answers. Every page that uses
 * useQuery gets this for free: the saved copy is stale, so it refetches on mount.
 *
 * Privacy: nothing is kept while viewing as someone else, the copy is dropped on sign-out and
 * idle sign-out, and it expires after a day. Roster holds no patient information (ADR 0004).
 */
import { dehydrate, hydrate, type QueryClient } from "@tanstack/react-query";

const KEY = "roster.cache.v1";
const MAX_AGE = 24 * 60 * 60_000;
/** localStorage holds about 5 MB per site; leave room for everything else. */
const MAX_CHARS = 1_500_000;
/** Lists that are cheap to refetch or only make sense live. */
const SKIP = new Set(["search", "view-as", "owner"]);

/** A new build may change data shapes: its scripts have new names, so their names make a good version. */
function buildId(): string {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src]');
  return s?.src ?? "dev";
}

const viewingAs = () => {
  try {
    return !!sessionStorage.getItem("roster.viewAs");
  } catch {
    return false;
  }
};

export function restoreCache(qc: QueryClient): void {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw || viewingAs()) return;
    const saved = JSON.parse(raw) as { at: number; build: string; state: unknown };
    if (Date.now() - saved.at > MAX_AGE || saved.build !== buildId()) {
      localStorage.removeItem(KEY);
      return;
    }
    hydrate(qc, saved.state as Parameters<typeof hydrate>[1]);
    // Always check who is signed in on load, however fresh the saved copy is.
    void qc.invalidateQueries({ queryKey: ["me"], refetchType: "none" });
  } catch {
    localStorage.removeItem(KEY);
  }
}

function save(qc: QueryClient) {
  if (viewingAs()) return;
  // Roster support looking at a company (docs/adr/0071): its data never stays in staff's browser.
  if (qc.getQueryData<{ support?: unknown } | null>(["me"])?.support) return clearPersistedCache();
  try {
    const state = dehydrate(qc, {
      shouldDehydrateQuery: (q) => q.state.status === "success" && q.state.data !== undefined && !SKIP.has(String(q.queryKey[0])),
    });
    // Signed out: keep nothing.
    if (!state.queries.some((q) => q.queryKey[0] === "me" && q.state.data)) {
      localStorage.removeItem(KEY);
      return;
    }
    let json = JSON.stringify({ at: Date.now(), build: buildId(), state });
    if (json.length > MAX_CHARS) {
      // Too big: keep the most recently used lists only.
      state.queries.sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
      while (state.queries.length > 1 && json.length > MAX_CHARS) {
        state.queries.splice(Math.ceil(state.queries.length * 0.7));
        json = JSON.stringify({ at: Date.now(), build: buildId(), state });
      }
    }
    localStorage.setItem(KEY, json);
  } catch {
    // Full or blocked storage: the app works without the copy.
  }
}

/** Saves the cache a moment after it changes, and when the page is hidden. */
export function startPersisting(qc: QueryClient): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  qc.getQueryCache().subscribe((e) => {
    if (e.type !== "updated" || e.action.type !== "success") return;
    clearTimeout(timer);
    timer = setTimeout(() => save(qc), 2000);
  });
  const flush = () => {
    clearTimeout(timer);
    save(qc);
  };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
}

export function clearPersistedCache(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing kept.
  }
}
