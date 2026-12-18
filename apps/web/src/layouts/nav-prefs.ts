/**
 * Each manager's navigation preferences, kept on this device (round 3: preferences live in
 * localStorage first, no tables): pinned pages (SHL6), collapsed sidebar groups (NAV5), the four
 * phone tabs (NAV2), the start page (SHL17), recently visited pages and records (NAV7) and the
 * last filters on each page (NAV9).
 */
import { useSyncExternalStore } from "react";

export type StartPageChoice = "today" | "calendar" | "coverage";

export interface Recent {
  /** Path and search, e.g. "/scribes/abc". */
  to: string;
  /** The page's title when it was visited, e.g. "Sam Rivera". */
  title: string;
  at: number;
}

export interface NavPrefs {
  pinned: string[];
  collapsed: string[];
  /** Up to four nav ids for the phone tab bar; null = the default four. */
  tabs: string[] | null;
  start: StartPageChoice | null;
  recents: Recent[];
  /** Last search string per path, e.g. { "/coverage": "?from=2026-12-01&to=2026-12-14" }. */
  filters: Record<string, string>;
}

const EMPTY: NavPrefs = { pinned: [], collapsed: [], tabs: null, start: null, recents: [], filters: {} };
const listeners = new Set<() => void>();
let userKey = "roster.nav";
let cache: NavPrefs | null = null;

/** Preferences are per person: two managers sharing a computer each keep their own. */
export function setNavPrefsUser(userId: string) {
  const next = `roster.nav.${userId}`;
  if (next === userKey) return;
  userKey = next;
  cache = null;
  listeners.forEach((l) => l());
}

export function getNavPrefs(): NavPrefs {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(userKey);
    cache = raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<NavPrefs>) } : EMPTY;
  } catch {
    cache = EMPTY;
  }
  return cache;
}

export function updateNavPrefs(change: (p: NavPrefs) => Partial<NavPrefs>) {
  const prev = getNavPrefs();
  cache = { ...prev, ...change(prev) };
  try {
    localStorage.setItem(userKey, JSON.stringify(cache));
  } catch {
    // Still applies for this visit.
  }
  listeners.forEach((l) => l());
}

export function useNavPrefs(): NavPrefs {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getNavPrefs,
    () => EMPTY,
  );
}

export const togglePinned = (id: string) =>
  updateNavPrefs((p) => ({ pinned: p.pinned.includes(id) ? p.pinned.filter((x) => x !== id) : [...p.pinned, id] }));

export const toggleCollapsed = (label: string) =>
  updateNavPrefs((p) => ({ collapsed: p.collapsed.includes(label) ? p.collapsed.filter((x) => x !== label) : [...p.collapsed, label] }));

/** Keeps the last 8 distinct places; the command bar shows 5. */
export function addRecent(r: Omit<Recent, "at">) {
  updateNavPrefs((p) => ({ recents: [{ ...r, at: Date.now() }, ...p.recents.filter((x) => x.to !== r.to)].slice(0, 8) }));
}

/**
 * Address parts that open one record or a one-off action: remembered filters leave them out, so
 * coming back to a page from the menu doesn't reopen a dialog.
 */
const ONE_OFF = /^(go|new|open|edit|shift|comments|id|request|dm|focus|highlight|token|date)$/i;

/** The search string worth remembering for a page, or "" when only one-off parts were there. */
export function filtersOf(search: string): string {
  const params = new URLSearchParams(search);
  for (const k of [...params.keys()]) if (ONE_OFF.test(k)) params.delete(k);
  const s = params.toString();
  return s ? `?${s}` : "";
}

export function rememberFilters(path: string, search: string) {
  const f = filtersOf(search);
  if ((getNavPrefs().filters[path] ?? "") === f) return;
  updateNavPrefs((p) => {
    const filters = { ...p.filters };
    if (f) filters[path] = f;
    else delete filters[path];
    return { filters };
  });
}
