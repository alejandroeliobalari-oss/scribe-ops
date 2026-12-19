/**
 * Each manager's navigation preferences, kept on this device (round 3: preferences live in
 * localStorage first, no tables): pinned pages (SHL6), collapsed sidebar groups (NAV5), the four
 * phone tabs (NAV2), the start page (SHL17), recently visited pages and records (NAV7) and the
 * last filters on each page (NAV9).
 */
import { useSyncExternalStore } from "react";

/** A nav item id, e.g. "today", "calendar", "coverage", "tasks" (EVE10: any page in the menu). */
export type StartPageChoice = string;

/** EVE4: the kinds of record kept in Recent and pinnable to the menu. */
export type RecordKind = "scribe" | "provider" | "shift" | "client";

/** One scribe, provider, shift or client opened recently or pinned (EVE4). */
export interface RecordRef {
  kind: RecordKind;
  id: string;
  /** "Sam Rivera", "Dr. Lee", "Mon, Dec 22 8:00 AM · Northside". */
  title: string;
  /** Where it opens, e.g. "/scribes/scr_1" or "/providers?id=prv_1". */
  to: string;
  at: number;
}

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
  /** EVE4: the last 10 scribes, providers, shifts and clients opened, newest first. */
  records: RecordRef[];
  /** EVE4: records pinned to the top of the menu, in the order pinned. */
  pinnedRecords: RecordRef[];
}

const EMPTY: NavPrefs = { pinned: [], collapsed: [], tabs: null, start: null, recents: [], filters: {}, records: [], pinnedRecords: [] };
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

/** Issue #60: the Open shifts page became a Coverage tab, so saved phone tabs and pins point at Coverage. */
function retireOpenShifts(p: NavPrefs): NavPrefs {
  const swap = (ids: string[]) => [...new Set(ids.map((x) => (x === "open-shifts" ? "coverage" : x)))];
  return { ...p, pinned: swap(p.pinned), tabs: p.tabs ? swap(p.tabs) : p.tabs };
}

export function getNavPrefs(): NavPrefs {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(userKey);
    cache = raw ? retireOpenShifts({ ...EMPTY, ...(JSON.parse(raw) as Partial<NavPrefs>) }) : EMPTY;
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

// ---- Recent and pinned records (EVE4) ---------------------------------------------------------

export const RECORDS_KEPT = 10;
export const recordKey = (r: Pick<RecordRef, "kind" | "id">) => `${r.kind}:${r.id}`;

/** Remembers that a record was opened; keeps the last 10 distinct ones and refreshes a pin's title. */
export function addRecord(r: Omit<RecordRef, "at">) {
  const key = recordKey(r);
  updateNavPrefs((p) => ({
    records: [{ ...r, at: Date.now() }, ...p.records.filter((x) => recordKey(x) !== key)].slice(0, RECORDS_KEPT),
    pinnedRecords: p.pinnedRecords.map((x) => (recordKey(x) === key ? { ...x, title: r.title, to: r.to } : x)),
  }));
}

export const isRecordPinned = (p: NavPrefs, r: Pick<RecordRef, "kind" | "id">) => p.pinnedRecords.some((x) => recordKey(x) === recordKey(r));

export function togglePinnedRecord(r: Omit<RecordRef, "at">) {
  const key = recordKey(r);
  updateNavPrefs((p) => ({
    pinnedRecords: p.pinnedRecords.some((x) => recordKey(x) === key) ? p.pinnedRecords.filter((x) => recordKey(x) !== key) : [...p.pinnedRecords, { ...r, at: Date.now() }],
  }));
}

export const forgetRecords = () => updateNavPrefs(() => ({ records: [] }));

// The record on screen now, so the command bar can offer "Pin Sam Rivera to the menu".
let current: Omit<RecordRef, "at"> | null = null;
const currentListeners = new Set<() => void>();
export function setCurrentRecord(r: Omit<RecordRef, "at"> | null) {
  current = r;
  currentListeners.forEach((l) => l());
}
export function useCurrentRecord(): Omit<RecordRef, "at"> | null {
  return useSyncExternalStore(
    (cb) => {
      currentListeners.add(cb);
      return () => currentListeners.delete(cb);
    },
    () => current,
    () => null,
  );
}
