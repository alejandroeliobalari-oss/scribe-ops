/**
 * Reports (workstream 8): Division comparison, coverage per Provider, call-out patterns,
 * overtime and incentive spend, headcount and turnover, hours saved, the coverage forecast
 * and the unfilled-risk list. Served by GET /api/metrics/{reports,roi,forecast,unfilled-risk}.
 */
import { z } from "zod";
import { AUTOMATION_KINDS } from "./domain";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const month = z.string().regex(/^\d{4}-\d{2}$/, "YYYY-MM");
const ref = z.object({ id: z.string(), name: z.string() });

/** Shown for Providers with no Division. */
export const NO_DIVISION = { id: "", name: "No division" } as const;

export const DivisionRow = z.object({
  id: z.string(),
  name: z.string(),
  total: z.number().int(),
  assigned: z.number().int(),
  fillRate: z.number().nullable(),
  callOuts: z.number().int(),
  /** Call-outs per 100 assigned Shifts. */
  callOutRate: z.number().nullable(),
  overtimeHours: z.number(),
  incentiveCents: z.number().int(),
  /** Attendance (workstream 7): Shifts marked late or no-show. 0 when clock-in isn't used. */
  late: z.number().int(),
  noShows: z.number().int(),
});
export type DivisionRow = z.infer<typeof DivisionRow>;

export const ProviderCoverageRow = z.object({
  id: z.string(),
  name: z.string(),
  division: z.string(),
  total: z.number().int(),
  assigned: z.number().int(),
  /** Share of the Provider's clinics that had a Scribe, 0..1. */
  rate: z.number().nullable(),
});
export type ProviderCoverageRow = z.infer<typeof ProviderCoverageRow>;

export const CountRow = z.object({ id: z.string(), name: z.string(), count: z.number().int(), shifts: z.number().int(), rate: z.number().nullable() });
export type CountRow = z.infer<typeof CountRow>;

export const SpendMonth = z.object({ month, overtimeHours: z.number(), incentiveCents: z.number().int(), incentiveShifts: z.number().int() });
export type SpendMonth = z.infer<typeof SpendMonth>;

export const HeadcountMonth = z.object({ month, active: z.number().int(), hires: z.number().int(), departures: z.number().int() });
export type HeadcountMonth = z.infer<typeof HeadcountMonth>;

export const ReportsSummary = z.object({
  range: z.object({ from: isoDate, to: isoDate }),
  weeklyHoursLimit: z.number(),
  divisions: z.array(DivisionRow),
  providers: z.array(ProviderCoverageRow),
  callOuts: z.object({
    total: z.number().int(),
    byScribe: z.array(CountRow),
    bySite: z.array(CountRow),
    /** Call-outs per weekday, 0 = Sunday. */
    byWeekday: z.array(z.number().int()).length(7),
  }),
  spend: z.array(SpendMonth),
  headcount: z.array(HeadcountMonth),
});
export type ReportsSummary = z.infer<typeof ReportsSummary>;

/** Hours saved versus doing it all by hand in Humanity (MET5). */
export const RoiSummary = z.object({
  since: isoDate.nullable(),
  totalHours: z.number(),
  /** Average hours saved per week since the first automated action. */
  perWeek: z.number(),
  months: z.array(z.object({ month, hours: z.number(), actions: z.number().int() })),
  byKind: z.record(z.enum(AUTOMATION_KINDS), z.object({ count: z.number().int(), hours: z.number() })),
});
export type RoiSummary = z.infer<typeof RoiSummary>;

export const ForecastWeek = z.object({
  weekStart: isoDate,
  shifts: z.number().int(),
  open: z.number().int(),
  /** Assigned to a Scribe whose Last Day Available is before the Shift. */
  departing: z.number().int(),
  /** Assigned to a Scribe with approved time off (or still finding coverage) that day. */
  timeOff: z.number().int(),
  expectedGaps: z.number().int(),
});
export type ForecastWeek = z.infer<typeof ForecastWeek>;

export const CoverageForecast = z.object({
  asOf: isoDate,
  weeks: z.array(ForecastWeek),
  departures: z.array(z.object({ scribe: ref, lastDayAvailable: isoDate, shiftsAfter: z.number().int() })),
});
export type CoverageForecast = z.infer<typeof CoverageForecast>;

export const RISK_LEVELS = ["high", "medium", "low"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const UnfilledRisk = z.object({
  shiftId: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  site: ref,
  provider: ref,
  /** Estimated chance it is still unfilled at start, 0..1. */
  risk: z.number(),
  level: z.enum(RISK_LEVELS),
  /** Plain reasons, e.g. "Fridays at North fill 40% of the time". */
  reasons: z.array(z.string()),
});
export type UnfilledRisk = z.infer<typeof UnfilledRisk>;

export const riskLevel = (risk: number): RiskLevel => (risk >= 0.5 ? "high" : risk >= 0.25 ? "medium" : "low");

/** Who gets the monthly leadership report (MET4). */
export const REPORT_RECIPIENTS = ["account_managers", "account_managers_and_senior_chiefs", "senior_chiefs"] as const;
export const ReportRecipients = z.enum(REPORT_RECIPIENTS);
export type ReportRecipients = z.infer<typeof ReportRecipients>;
export const REPORT_RECIPIENT_LABELS: Record<ReportRecipients, string> = {
  account_managers: "Senior Account Managers",
  account_managers_and_senior_chiefs: "Senior Account Managers and Senior Chief Scribes",
  senior_chiefs: "Senior Chief Scribes only",
};

export const ReportSettings = z.object({
  /** Monday briefing email (AI1), local hour in the org time zone. */
  briefingOn: z.boolean(),
  briefingHour: z.number().int().min(0).max(23),
  /** Monthly leadership report (MET4) on the 1st. */
  monthlyReportOn: z.boolean(),
  monthlyRecipients: ReportRecipients,
  /** Monthly one-question rating email to every Provider with an email, on the 1st. */
  providerPulseOn: z.boolean(),
  /** Automatic intro email to a Provider a week before a new regular Scribe starts (PRO8). Starts off. */
  scribeIntrosOn: z.boolean(),
});
export type ReportSettings = z.infer<typeof ReportSettings>;

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** AI7: one paragraph about a Scribe's record, with the facts it was written from. */
export interface ScribeSummary {
  text: string;
  facts: Record<string, unknown>;
  /** False when the AI was unavailable and the plain version is shown. */
  byAi: boolean;
}

/** Preview of this week's Monday briefing for the signed-in manager (Settings > Reports). */
export interface BriefingPreview {
  subject: string;
  body: string;
}
