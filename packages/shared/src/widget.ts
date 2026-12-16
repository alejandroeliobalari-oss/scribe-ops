/**
 * Owned by workstream: Android and Mac wrappers + widget.
 * Contract for GET /api/widget/summary, read by the Android home-screen widget
 * (apps/android, WidgetSummary.kt mirrors these field names).
 */
import { z } from "zod";
import { FillMode, Role } from "./domain";

/** An upcoming Open Shift as one widget row. `label` is preformatted in the Site's timezone. */
export const WidgetShift = z.object({
  id: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  siteName: z.string(),
  providerName: z.string(),
  /** e.g. "Today · 1:00 PM – 10:00 PM" or "Thu, Dec 18 · 7:00 AM – 7:00 PM". */
  label: z.string(),
  fillMode: FillMode,
  /** Pending Shift Requests; always 0 for Scribes. */
  pendingRequests: z.number().int().min(0),
});
export type WidgetShift = z.infer<typeof WidgetShift>;

/** Today's Shifts across all Sites, each Site's "today" in its own timezone. */
export const WidgetCoverage = z.object({
  total: z.number().int().min(0),
  covered: z.number().int().min(0),
  open: z.number().int().min(0),
});
export type WidgetCoverage = z.infer<typeof WidgetCoverage>;

export const WidgetSummary = z.object({
  role: Role,
  generatedAt: z.string(),
  /** Admin: coverage for every Site today. Scribe: null. */
  today: WidgetCoverage.nullable(),
  /**
   * Admin: upcoming Open Shifts that have pending Shift Requests, soonest first.
   * Scribe: upcoming Open Shifts at Sites they have Site Training for.
   */
  shifts: z.array(WidgetShift),
  /** Rows left out of `shifts` because of the row limit. */
  moreShifts: z.number().int().min(0),
  /** Admin: all upcoming Open Shifts (with or without requests). Scribe: same as the list size + moreShifts. */
  openShiftsTotal: z.number().int().min(0),
  /** Admin: Drop Requests waiting for approval. Scribe: 0. */
  pendingDropRequests: z.number().int().min(0),
  /** Scribe: their next assigned Shift. Admin: null. */
  nextShift: WidgetShift.nullable(),
});
export type WidgetSummary = z.infer<typeof WidgetSummary>;

/** Rows the widget shows at most; the rest is counted in `moreShifts`. */
export const WIDGET_SHIFT_LIMIT = 5;
