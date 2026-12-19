/**
 * Calendar and scheduling upgrades shared by the api and web: Closures (holidays, Site
 * closures, Provider out of office), draft schedules and publishing, bulk edits, copying
 * days and weeks, Shift Presets, saved calendar filters and the Provider timeline.
 * Owned by workstream 3: Calendar and scheduling.
 */
import { z } from "zod";
import { addDays } from "./schedule";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM");

// ---- Closures --------------------------------------------------------------

export const CLOSURE_KINDS = ["holiday", "site_closure", "provider_out"] as const;
export const ClosureKind = z.enum(CLOSURE_KINDS);
export type ClosureKind = z.infer<typeof ClosureKind>;

export const CLOSURE_KIND_LABELS: Record<ClosureKind, string> = {
  holiday: "Holiday",
  site_closure: "Site closed",
  provider_out: "Provider out of office",
};

/**
 * A holiday (whole org, or one Site when siteId is set), a Site closure (siteId), or a
 * Provider out of office (providerId). Dates are inclusive.
 */
export const ClosureInput = z
  .object({
    kind: ClosureKind,
    name: z.string().trim().min(1).max(80),
    startDate: isoDate,
    endDate: isoDate,
    siteId: z.string().min(1).nullable().default(null),
    providerId: z.string().min(1).nullable().default(null),
    /** What to do with Shifts already on those days: cancel them (default) or leave them for the Admin. */
    affected: z.enum(["cancel", "keep"]).default("cancel"),
    /**
     * Provider out only: set when the Provider cancelled their clinic (rather than a planned
     * absence), to when they told us. The Shifts it cancels count as Provider cancellations.
     */
    noticeAt: z.string().datetime({ offset: true }).nullable().default(null),
  })
  .refine((c) => c.endDate >= c.startDate, { message: "The last day must be on or after the first day.", path: ["endDate"] })
  .refine((c) => c.kind !== "site_closure" || !!c.siteId, { message: "Choose the site that is closed.", path: ["siteId"] })
  .refine((c) => c.kind !== "provider_out" || !!c.providerId, { message: "Choose the provider who is out.", path: ["providerId"] })
  .refine((c) => addDays(c.startDate, 366) > c.endDate, { message: "A closure can be at most a year long.", path: ["endDate"] });
export type ClosureInput = z.input<typeof ClosureInput>;

export interface ClosureView {
  id: string;
  kind: ClosureKind;
  name: string;
  startDate: string;
  endDate: string;
  siteId: string | null;
  siteName: string | null;
  providerId: string | null;
  providerName: string | null;
  /** When the Provider told us they cancelled their clinic; null = a planned closure. */
  noticeAt: string | null;
}

export interface ClosureLike {
  startDate: string;
  endDate: string;
  siteId: string | null;
  providerId: string | null;
}

/** Whether a Closure covers a Shift (or a Pattern's occurrence) at this Site, for this Provider, on this Site-local date. */
export function closureCovers(c: ClosureLike, s: { date: string; siteId: string; providerId: string }): boolean {
  return (
    s.date >= c.startDate &&
    s.date <= c.endDate &&
    (c.siteId === null || c.siteId === s.siteId) &&
    (c.providerId === null || c.providerId === s.providerId)
  );
}

/** "Thanksgiving · Thu Nov 26" / "Dr. Lee out · Dec 21 – Jan 2" style label for lists. */
export function describeClosure(c: Pick<ClosureView, "kind" | "name" | "siteName" | "providerName"> & { noticeAt?: string | null }): string {
  if (c.kind === "provider_out") return `${c.providerName ?? "Provider"} ${c.noticeAt ? "cancelled clinic" : "out"}: ${c.name}`;
  if (c.kind === "site_closure") return `${c.siteName ?? "Site"} closed: ${c.name}`;
  return c.siteName ? `${c.name} (${c.siteName})` : c.name;
}

/** What a new Closure did to Shifts already on its days. */
export interface ClosureResult {
  closure: ClosureView;
  cancelled: number;
  kept: number;
}

// ---- Draft schedules -------------------------------------------------------

export interface PublishingState {
  /** Shifts after this Site-local date are drafts; null = draft schedules are off. */
  publishedThrough: string | null;
  /** Draft Shifts waiting to be published, and the last date they run to. */
  draftCount: number;
  lastDraftDate: string | null;
}

export const PublishInput = z.object({
  /** Publish every draft Shift on or before this date, and keep building drafts after it. */
  through: isoDate,
});
export type PublishInput = z.infer<typeof PublishInput>;

export const DraftModeInput = z.object({
  /** Turn draft schedules on (Shifts after `publishedThrough` start as drafts) or off (publishes every draft). */
  enabled: z.boolean(),
  publishedThrough: isoDate.optional(),
});
export type DraftModeInput = z.infer<typeof DraftModeInput>;

export interface PublishResult {
  published: number;
  scribesNotified: number;
  publishedThrough: string | null;
}

/** The last day of the month a date falls in. */
export function endOfMonth(date: string): string {
  const [y, m] = date.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

// ---- Bulk edit, copy, presets ------------------------------------------------

export const BULK_MAX = 200;

export const BulkEditInput = z.object({
  shiftIds: z.array(z.string().min(1)).min(1).max(BULK_MAX),
  /** One action per request. */
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("assign"), scribeId: z.string().min(1).nullable() }),
    z.object({ type: z.literal("cancel") }),
    z.object({ type: z.literal("restore") }),
    /** New Site-local start and end times, keeping each Shift's date. */
    z.object({ type: z.literal("times"), startTime: hhmm, endTime: hhmm }),
    z.object({ type: z.literal("move_site"), siteId: z.string().min(1) }),
  ]),
});
export type BulkEditInput = z.infer<typeof BulkEditInput>;

export interface BulkEditResult {
  changed: number;
  /** Shifts left alone (out of scope, not found, or the change didn't apply). */
  skipped: number;
  /** How to put the changed Shifts back (the Undo toast). */
  undo: UndoInput;
}

/** A Shift's editable state, for Undo. */
export const ShiftSnapshot = z.object({
  id: z.string().min(1),
  providerId: z.string().min(1),
  siteId: z.string().min(1),
  scribeId: z.string().min(1).nullable(),
  startsAt: z.string(),
  endsAt: z.string(),
  cancelled: z.boolean(),
});
export type ShiftSnapshot = z.infer<typeof ShiftSnapshot>;

/** Undo (SCH13): put Shifts back as they were and remove Shifts an edit created (copies, split halves). */
export const UndoInput = z.object({
  restore: z.array(ShiftSnapshot).max(BULK_MAX).default([]),
  removeIds: z.array(z.string().min(1)).max(BULK_MAX * 12).default([]),
});
export type UndoInput = z.input<typeof UndoInput>;

export function snapshotOf(s: { id: string; providerId: string; siteId: string; scribeId: string | null; startsAt: string; endsAt: string; status: string }): ShiftSnapshot {
  return { id: s.id, providerId: s.providerId, siteId: s.siteId, scribeId: s.scribeId, startsAt: s.startsAt, endsAt: s.endsAt, cancelled: s.status === "cancelled" };
}

export const CopyInput = z.object({
  /** Copy the Shifts on Site-local dates from..to (a day or a week) ... */
  from: isoDate,
  to: isoDate,
  /** ... to the same weekdays starting on this date, this many times (1 = once). */
  targetStart: isoDate,
  repeat: z.number().int().min(1).max(12).default(1),
  /** Keep each Shift's Scribe, or create the copies as Open Shifts. */
  keepScribes: z.boolean().default(true),
  siteId: z.string().optional(),
  providerId: z.string().optional(),
})
  .refine((c) => c.to >= c.from && addDays(c.from, 7) > c.to, { message: "Copy a day or a week at most.", path: ["to"] });
export type CopyInput = z.input<typeof CopyInput>;

export interface CopyResult {
  created: number;
  /** Copies not made because the Provider already had a Shift at that time, or a Closure covers the day. */
  skipped: number;
  createdIds: string[];
}

export const ShiftPresetInput = z.object({
  name: z.string().trim().min(1).max(40),
  startTime: hhmm,
  endTime: hhmm,
  siteId: z.string().min(1).nullable().default(null),
  providerId: z.string().min(1).nullable().default(null),
});
export type ShiftPresetInput = z.input<typeof ShiftPresetInput>;
export interface ShiftPresetView {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  siteId: string | null;
  providerId: string | null;
}

/** Split one Shift into two back to back at a Site-local time; the second half can go to another Scribe. */
export const SplitInput = z.object({
  at: hhmm,
  secondScribeId: z.string().min(1).nullable(),
});
export type SplitInput = z.infer<typeof SplitInput>;

// ---- Saved filters -----------------------------------------------------------

/** Calendar query-string keys a saved filter may keep. */
export const SAVED_VIEW_KEYS = ["site", "provider", "scribe", "view"] as const;

export const SavedViewInput = z.object({
  name: z.string().trim().min(1).max(40),
  params: z.string().max(400),
});
export type SavedViewInput = z.infer<typeof SavedViewInput>;
export interface SavedView {
  id: string;
  name: string;
  params: string;
}

/** Keeps only the calendar filter keys of a query string, sorted, so equal filters compare equal. */
export function cleanViewParams(qs: string): string {
  const src = new URLSearchParams(qs);
  const out = new URLSearchParams();
  for (const k of SAVED_VIEW_KEYS) {
    const v = src.get(k);
    if (v) out.set(k, v);
  }
  return out.toString();
}

// ---- Pattern change preview and expiry --------------------------------------

export interface PatternPreviewItem {
  /** Site-local date. */
  date: string;
  change: "add" | "move" | "remove" | "reassign";
  /** The Shift as it is now (move, remove, reassign). */
  before?: { startsAt: string; endsAt: string; scribeName: string | null };
  /** The Shift as it will be (add, move, reassign). */
  after?: { startsAt: string; endsAt: string; scribeName: string | null };
}

export interface PatternPreview {
  items: PatternPreviewItem[];
  /** Days the pattern would have a Shift on but a Closure covers. */
  closedDays: string[];
  /** Shifts the Admin changed by hand; they keep their changes. */
  keptExceptions: number;
  timezone: string;
}

/** Regular schedules ending within this many days get a reminder. */
export const PATTERN_EXPIRY_NOTICE_DAYS = 30;

// ---- Timeline ----------------------------------------------------------------

/** Minutes between two Shifts, by end of the first and start of the second (negative = overlap). */
export function gapMinutes(a: { endsAt: string }, b: { startsAt: string }): number {
  return Math.round((Date.parse(b.startsAt) - Date.parse(a.endsAt)) / 60_000);
}
