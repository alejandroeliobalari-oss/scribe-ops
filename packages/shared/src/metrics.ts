/**
 * Metrics and departure contracts. Owned by the "Directories, documents and metrics" workstream.
 * The assistant workstream returns `Departures` from GET /api/assistant/departures.
 */
import { z } from "zod";
import { AUTOMATION_KINDS, type AutomationKind } from "./domain";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const ref = z.object({ id: z.string(), name: z.string() });

/**
 * Rough admin minutes each automated action saves, used for "estimated hours saved".
 * Estimates, not measurements: tune them as Ale learns how long each task took by hand.
 */
export const MINUTES_SAVED_PER_AUTOMATION: Record<AutomationKind, number> = {
  provider_notice: 5,
  shift_reminder: 3,
  announcement: 10,
  booking_invite: 10,
  lda_request: 5,
  suggestion_approved: 4,
  task_from_email: 4,
  task_from_whatsapp: 4,
  pickup_email: 3,
  provider_preview: 5,
  task_auto_closed: 2,
  rule_fired: 3,
};

export const MetricsQuery = z.object({ from: isoDate, to: isoDate });
export type MetricsQuery = z.infer<typeof MetricsQuery>;

export const HoursRow = z.object({ id: z.string(), name: z.string(), hours: z.number(), shifts: z.number().int() });
export type HoursRow = z.infer<typeof HoursRow>;

export const MetricsSummary = z.object({
  range: MetricsQuery,
  shifts: z.object({
    /** Non-cancelled Shifts starting in range. */
    total: z.number().int(),
    assigned: z.number().int(),
    open: z.number().int(),
    /** assigned / total, 0..1; null when there are no Shifts. */
    fillRate: z.number().nullable(),
  }),
  /** Open Shifts in range, soonest first. */
  unfilled: z.array(
    z.object({ id: z.string(), startsAt: z.string(), endsAt: z.string(), site: ref, provider: ref }),
  ),
  hoursByScribe: z.array(HoursRow),
  hoursBySite: z.array(HoursRow),
  /** Shifts that went from open to assigned, measured from openedAt to filledAt. */
  timeToFill: z.object({
    filled: z.number().int(),
    medianHours: z.number().nullable(),
    averageHours: z.number().nullable(),
  }),
  automation: z.object({
    byKind: z.record(z.enum(AUTOMATION_KINDS), z.number().int()),
    total: z.number().int(),
    estimatedHoursSaved: z.number(),
  }),
  /** Fill rate per week (weeks start Monday). */
  weekly: z.array(z.object({ weekStart: isoDate, total: z.number().int(), assigned: z.number().int() })),
});
export type MetricsSummary = z.infer<typeof MetricsSummary>;

/** A scribe whose Last Day Available is coming up. */
export const DepartingScribe = z.object({
  scribeId: z.string(),
  name: z.string(),
  lastDayAvailable: isoDate,
  daysLeft: z.number().int(),
  ldaConfirmedAt: z.string().nullable(),
  /** Average weekly assigned hours over the next 4 weeks. */
  weeklyHours: z.number(),
  providers: z.array(ref),
  sites: z.array(ref),
});
export type DepartingScribe = z.infer<typeof DepartingScribe>;

const WindowTotals = z.object({ scribes: z.number().int(), weeklyHours: z.number() });
export const Departures = z.object({
  asOf: isoDate,
  scribes: z.array(DepartingScribe),
  within: z.object({ d30: WindowTotals, d60: WindowTotals, d90: WindowTotals }),
});
export type Departures = z.infer<typeof Departures>;
