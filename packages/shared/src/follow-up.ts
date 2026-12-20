/**
 * Notifications and follow-up (ideas round three, WS3, docs/adr/0044): what changed since I last
 * looked (EVE3), snoozing Tasks, approvals and change requests (EVE9), and the feature usage report
 * (TRU2). Pure types and rules shared by web and api. No patient information anywhere (docs/adr/0004).
 */
import { z } from "zod";
import type { ActivityEntity } from "./activity";
import { dateFormat } from "./intl";

// ---------------------------------------------------------------------------
// EVE3: what changed since I last looked

/** Pages that remember when you last looked and mark what changed since. */
export const SEEN_PAGES = ["calendar", "coverage", "tasks", "open_shifts", "approvals"] as const;
export const SeenPage = z.enum(SEEN_PAGES);
export type SeenPage = z.infer<typeof SeenPage>;

/** Activity Log entity types each page cares about. */
export const SEEN_PAGE_ENTITIES: Record<SeenPage, ActivityEntity[]> = {
  calendar: ["shift", "closure", "pattern"],
  coverage: ["shift", "open_shift", "shift_request", "drop_request"],
  tasks: ["task"],
  open_shifts: ["open_shift", "shift_request", "drop_request", "shift"],
  approvals: ["shift_request", "drop_request", "time_off", "time_card"],
};

/** Older visits than this don't count: the list would be too long to be useful. */
export const SEEN_MAX_DAYS = 14;
/** At most this many changes are listed; the count still says how many there were. */
export const SEEN_MAX_ITEMS = 30;

export const SeenInput = z.object({
  /** The last look this tab already used, so a reload keeps the same marks. */
  since: z.string().datetime().nullable().optional(),
});
export type SeenInput = z.infer<typeof SeenInput>;

export interface ChangeItem {
  id: string;
  at: string;
  actorName: string;
  summary: string;
  subject: string | null;
  entityType: ActivityEntity;
  entityId: string | null;
  /** Where to jump to see it. */
  link: string;
}

export interface ChangesView {
  page: SeenPage;
  /** When you last looked; null on your first visit (nothing is marked then). */
  since: string | null;
  /** How many changes by other people since then (may be more than items). */
  count: number;
  items: ChangeItem[];
  /** Entity ids changed since then, for "new/changed" marks on rows and chips. */
  changedIds: string[];
}

/** "3 changes since you last looked 2 hours ago". */
export function changesLine(count: number, sinceAgo: string): string {
  if (!count) return `No changes since you last looked ${sinceAgo}.`;
  return `${count} change${count === 1 ? "" : "s"} since you last looked ${sinceAgo}`;
}

/** Where an Activity Log entry about this entity opens. */
export function changeLink(page: SeenPage, entityType: ActivityEntity, entityId: string | null): string {
  if (entityType === "task") return entityId ? `/tasks?task=${entityId}` : "/tasks";
  if (entityType === "shift" && entityId && page === "calendar") return `/?shift=${entityId}`;
  if (entityType === "time_off") return "/time-off";
  if (entityType === "time_card") return "/time-cards";
  return page === "calendar" ? "/" : `/${page.replace("_", "-")}`;
}

// ---------------------------------------------------------------------------
// EVE9: snooze Tasks, approvals and change requests

export const SNOOZE_ITEM_TYPES = ["task", "call_out", "pickup", "drop", "swap", "time_card", "time_off", "overtime", "suggestion", "scribe_change", "credential"] as const;
export const SnoozeItemType = z.enum(SNOOZE_ITEM_TYPES);
export type SnoozeItemType = z.infer<typeof SnoozeItemType>;

export const SNOOZE_CHOICES = ["later_today", "tomorrow", "next_week"] as const;
export type SnoozeChoice = (typeof SNOOZE_CHOICES)[number];
export const SNOOZE_CHOICE_LABEL: Record<SnoozeChoice, string> = {
  later_today: "Later today",
  tomorrow: "Tomorrow morning",
  next_week: "Next week",
};

export const SnoozeInput = z.object({
  itemType: SnoozeItemType,
  itemId: z.string().min(1).max(80),
  until: z.string().datetime(),
  /** What it is, for the "back from snooze" notification. Names only, never patient information. */
  title: z.string().trim().min(1).max(160),
  link: z.string().regex(/^\/[A-Za-z0-9_\-/?=&.%]*$/).max(200),
});
export type SnoozeInput = z.infer<typeof SnoozeInput>;

export interface SnoozeView {
  itemType: SnoozeItemType;
  itemId: string;
  until: string;
  title: string;
  link: string;
}

/** Longest snooze: a month. */
export const SNOOZE_MAX_DAYS = 31;
/** Hour (org time) that "tomorrow" and "next week" snoozes wake up. */
export const SNOOZE_MORNING_HOUR = 8;

/** Offset of a time zone from UTC at an instant, in minutes (New York in winter: -300). */
export function tzOffsetMinutes(at: Date, timeZone: string): number {
  const parts = dateFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const v = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(v("year"), v("month") - 1, v("day"), v("hour") % 24, v("minute"), v("second"));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** The instant of a wall-clock time (YYYY-MM-DD, hour) in a time zone. */
export function zonedInstant(date: string, hour: number, timeZone: string): Date {
  const guess = new Date(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  const off = tzOffsetMinutes(guess, timeZone);
  const first = new Date(guess.getTime() - off * 60_000);
  // Re-check across a DST change.
  const off2 = tzOffsetMinutes(first, timeZone);
  return off2 === off ? first : new Date(guess.getTime() - off2 * 60_000);
}

const dateInZone = (at: Date, timeZone: string) => dateFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * When a quick snooze choice ends. Later today: in 3 hours (or 8 AM tomorrow if that would be after
 * 9 PM). Tomorrow: 8 AM tomorrow. Next week: 8 AM next Monday.
 */
export function snoozeUntil(choice: SnoozeChoice, now: Date, timeZone: string, morningHour: number = SNOOZE_MORNING_HOUR): Date {
  const today = dateInZone(now, timeZone);
  if (choice === "later_today") {
    const later = new Date(now.getTime() + 3 * 3_600_000);
    const hour = Number(dateFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(later)) % 24;
    if (dateInZone(later, timeZone) === today && hour < 21) return later;
    return zonedInstant(addDays(today, 1), morningHour, timeZone);
  }
  if (choice === "tomorrow") return zonedInstant(addDays(today, 1), morningHour, timeZone);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const toMonday = ((8 - weekday) % 7) || 7;
  return zonedInstant(addDays(today, toMonday), morningHour, timeZone);
}

/** Is this snooze still running? */
export const isSnoozeActive = (s: { until: string } | undefined, now: Date = new Date()) => !!s && s.until > now.toISOString();

// ---------------------------------------------------------------------------
// TRU2: feature usage report

/** "admin" pages are nav ids (apps/web/src/routes/nav.ts); "portal" pages are portal tab ids. */
export const USAGE_AREAS = ["admin", "portal", "client"] as const;
export const UsageArea = z.enum(USAGE_AREAS);
export type UsageArea = z.infer<typeof UsageArea>;

export const PageViewInput = z.object({
  area: UsageArea,
  page: z.string().regex(/^[a-z0-9-]{1,40}$/),
});
export type PageViewInput = z.infer<typeof PageViewInput>;

/** Days the report covers; older rows are deleted by the nightly job. */
export const USAGE_DAYS = 30;
export const USAGE_KEEP_DAYS = 90;

export interface FeatureUsageRow {
  area: UsageArea;
  page: string;
  role: string;
  /** People in that role who opened the page at least once. */
  people: number;
  /** Days with at least one visit by someone in that role. */
  days: number;
  lastSeen: string;
}

export interface FeatureUsageView {
  /** First day counted (YYYY-MM-DD). */
  from: string;
  rows: FeatureUsageRow[];
  /** People per role who opened anything in the period, to read "3 of 4 chiefs". */
  activeByRole: Record<string, number>;
}

/** EVE1: the admin pages the caller's role opened in the last USAGE_DAYS days (GET /api/follow-up/usage/mine). */
export interface RoleUsageView {
  /** False until Roster has USAGE_DAYS days of views; the menu folds nothing until then. */
  ready: boolean;
  pages: string[];
}
