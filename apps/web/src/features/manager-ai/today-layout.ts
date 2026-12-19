/**
 * Today page card order and visibility (TDY7), per person in this browser. A Senior Chief and a
 * Chief need different cards first; preferences stay in localStorage for this round (no table).
 */
import { useCallback, useState } from "react";

export const TODAY_CARDS = ["callouts", "clock", "open", "approvals", "stale", "notes", "unusual", "mentions"] as const;
export type TodayCardId = (typeof TODAY_CARDS)[number];

export const TODAY_CARD_TITLE: Record<TodayCardId, string> = {
  callouts: "Call-outs today",
  clock: "Not clocked in",
  open: "Open in the next 48 hours",
  approvals: "Waiting for approval",
  stale: "Waiting over 2 days",
  notes: "Day notes and ops log",
  unusual: "Unusual patterns",
  mentions: "Mentions",
};

/** The dashboard sections around the cards (docs/adr/0038): each person can hide them; their place is fixed. */
export const TODAY_SECTIONS = ["glance", "tasks", "schedule", "coming", "ahead", "metrics", "oncall", "risks", "checkins", "goals"] as const;
export type TodaySectionId = (typeof TODAY_SECTIONS)[number];

export const TODAY_SECTION_TITLE: Record<TodaySectionId, string> = {
  glance: "Today at a glance",
  tasks: "My tasks",
  schedule: "Today's schedule",
  coming: "Coming up, next 7 days",
  ahead: "Open shifts, next 14 days",
  metrics: "This pay period",
  oncall: "On call tonight",
  risks: "Tomorrow's risk check",
  checkins: "New scribe check-ins",
  goals: "Division goals",
};

export interface TodayLayout {
  order: TodayCardId[];
  hidden: TodayCardId[];
  hiddenSections: TodaySectionId[];
}

const KEY = "roster.today.layout";
const DEFAULT: TodayLayout = { order: [...TODAY_CARDS], hidden: [], hiddenSections: [] };

/** Reads a saved layout, dropping unknown ids and adding cards that are new since it was saved. */
export function parseLayout(raw: string | null): TodayLayout {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<TodayLayout>) : null;
    if (!v || !Array.isArray(v.order)) return DEFAULT;
    const known = (ids: unknown[]) => ids.filter((x): x is TodayCardId => TODAY_CARDS.includes(x as TodayCardId));
    const order = [...new Set(known(v.order))];
    for (const id of TODAY_CARDS) if (!order.includes(id)) order.push(id);
    const sections = (Array.isArray(v.hiddenSections) ? v.hiddenSections : []).filter((x): x is TodaySectionId => TODAY_SECTIONS.includes(x as TodaySectionId));
    return { order, hidden: [...new Set(known(Array.isArray(v.hidden) ? v.hidden : []))], hiddenSections: [...new Set(sections)] };
  } catch {
    return DEFAULT;
  }
}

export function useTodayLayout(): [TodayLayout, (next: TodayLayout | null) => void] {
  const [layout, setLayout] = useState<TodayLayout>(() => {
    try {
      return parseLayout(localStorage.getItem(KEY));
    } catch {
      return DEFAULT;
    }
  });
  const save = useCallback((next: TodayLayout | null) => {
    const v = next ?? DEFAULT;
    setLayout(v);
    try {
      if (next) localStorage.setItem(KEY, JSON.stringify(v));
      else localStorage.removeItem(KEY);
    } catch {
      // Private mode: the layout just isn't remembered.
    }
  }, []);
  return [layout, save];
}

/** Moves a card one place up (-1) or down (+1). */
export function moveCard(order: TodayCardId[], id: TodayCardId, by: -1 | 1): TodayCardId[] {
  const i = order.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/**
 * The sentence at the top of Today (TDY2): the answer first. "1 shift is open in the next 48 hours.
 * Nothing else needs you." / "2 call-outs today and 3 requests waiting for approval."
 */
export function todaySentence(c: { callOuts: number; notClockedIn: number; openSoon: number; approvals: number; stale: number }): string {
  const parts: string[] = [];
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  if (c.callOuts) parts.push(`${n(c.callOuts, "call-out", "call-outs")} today`);
  if (c.notClockedIn) parts.push(`${n(c.notClockedIn, "scribe hasn't", "scribes haven't")} clocked in`);
  if (c.openSoon) parts.push(`${n(c.openSoon, "shift is", "shifts are")} open in the next 48 hours`);
  if (c.approvals) parts.push(`${n(c.approvals, "request is", "requests are")} waiting for approval`);
  if (c.stale) parts.push(`${n(c.stale, "item has", "items have")} waited over 2 days`);
  if (!parts.length) return "Nothing needs you right now.";
  const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
  if (parts.length === 1) return `${cap(parts[0]!)}. Nothing else needs you.`;
  return `${cap(parts.slice(0, -1).join(", "))} and ${parts[parts.length - 1]}.`;
}
