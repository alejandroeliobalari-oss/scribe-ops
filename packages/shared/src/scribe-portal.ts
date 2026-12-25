/**
 * Scribe portal, round two (workstream 3, docs/adr/0027): provider handoff notes (POR1), the
 * Sunday schedule email (POR2), the Document centre (POR5), the feedback button (POR6), the
 * monthly scribe pulse (POR7), the exit survey (POR8), my work history (POR10), profile
 * photos (POR11) and the pay period calendar (POR12). Pure rules and shapes shared by the API
 * and the web app. No patient information (docs/adr/0004): every free-text field is patientSafe.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";
import { addDays, weekdayOf } from "./schedule";
import { payPeriodOf } from "./portal";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

// ---------------------------------------------------------------------------
// Settings > Scribe portal

export const PortalSettings = z.object({
  /** POR2: the Sunday email with each Scribe's week. Each Scribe can turn it off under Me. */
  weeklyEmailOn: z.boolean(),
  /** Org-local hour on Sunday from which the email goes out (0-23). */
  weeklyEmailHour: z.number().int().min(0).max(23),
  /** POR7: one anonymous question a month. */
  pulseOn: z.boolean(),
  pulseQuestion: z.string().trim().min(5).max(200),
  /** Results for a Division show only once this many Scribes answered, so nobody can be singled out. */
  pulseMinGroup: z.number().int().min(3).max(50),
  /** POR8: three questions when a Last Day Available is confirmed. */
  exitSurveyOn: z.boolean(),
  /** POR12: pay day, in days after a pay period's last day (6 = the Friday after a Saturday end). */
  payDayOffset: z.number().int().min(0).max(21),
});
export type PortalSettings = z.infer<typeof PortalSettings>;

export const DEFAULT_PULSE_QUESTION = "How are you feeling about work this month?";

export const DEFAULT_PORTAL_SETTINGS: PortalSettings = {
  weeklyEmailOn: true,
  weeklyEmailHour: 17,
  pulseOn: true,
  pulseQuestion: DEFAULT_PULSE_QUESTION,
  pulseMinGroup: 5,
  exitSurveyOn: true,
  payDayOffset: 6,
};

// ---------------------------------------------------------------------------
// POR1 Provider handoff notes: tips a Scribe writes about a Provider, for the next Scribe.

export const HANDOFF_NOTE_MAX = 500;

export const HandoffNoteInput = z.object({
  body: patientSafe(z.string().trim().min(3).max(HANDOFF_NOTE_MAX)),
});
export type HandoffNoteInput = z.infer<typeof HandoffNoteInput>;

export const HandoffNoteView = z.object({
  id,
  providerId: id,
  providerName: z.string(),
  scribeId: id,
  /** First name only in the portal; full name for managers. */
  authorName: z.string(),
  body: z.string(),
  mine: z.boolean(),
  hidden: z.boolean(),
  hiddenByName: z.string().nullable(),
  updatedAt: z.string(),
});
export type HandoffNoteView = z.infer<typeof HandoffNoteView>;

/** The Providers a Scribe may write a tip about: worked with in the last N days, or scheduled with. */
export const HANDOFF_WORKED_DAYS = 120;

export const MyHandoffProvider = z.object({
  providerId: id,
  providerName: z.string(),
  lastWorked: isoDate.nullable(),
  note: HandoffNoteView.nullable(),
});
export type MyHandoffProvider = z.infer<typeof MyHandoffProvider>;

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

// ---------------------------------------------------------------------------
// POR2 Sunday schedule email

/** The Monday-to-Sunday week after a Sunday `today` (both YYYY-MM-DD). */
export function weekAfterSunday(today: string): { from: string; to: string } {
  const from = addDays(today, ((8 - weekdayOf(today)) % 7) || 7);
  return { from, to: addDays(from, 6) };
}

/** Is the Sunday email due now? Sunday, at or after the hour (org time). */
export function weeklyEmailDue(today: string, hour: number, s: Pick<PortalSettings, "weeklyEmailOn" | "weeklyEmailHour">): boolean {
  return s.weeklyEmailOn && weekdayOf(today) === 0 && hour >= s.weeklyEmailHour;
}

// ---------------------------------------------------------------------------
// POR5 Document centre: links and short text pages. No uploads (no R2 until Roster is paid for).

export const DOCUMENT_CATEGORIES = ["handbook", "policy", "workday", "training", "other"] as const;
export const DocumentCategory = z.enum(DOCUMENT_CATEGORIES);
export type DocumentCategory = z.infer<typeof DocumentCategory>;
export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  handbook: "Handbook",
  policy: "Policies",
  workday: "Workday how-tos",
  training: "Training",
  other: "Other",
};

export const DOCUMENT_PAGE_MAX = 20_000;

const httpsUrl = z
  .string()
  .trim()
  .max(1000)
  .url()
  .refine((u) => /^https:\/\//i.test(u), "Use a link that starts with https://");

export const PortalDocumentInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("link"),
    title: patientSafe(z.string().trim().min(2).max(120)),
    category: DocumentCategory,
    url: httpsUrl,
    summary: patientSafe(z.string().trim().max(300)).nullable().optional(),
    pinned: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("page"),
    title: patientSafe(z.string().trim().min(2).max(120)),
    category: DocumentCategory,
    body: patientSafe(z.string().trim().min(1).max(DOCUMENT_PAGE_MAX)),
    summary: patientSafe(z.string().trim().max(300)).nullable().optional(),
    pinned: z.boolean().optional(),
  }),
]);
export type PortalDocumentInput = z.infer<typeof PortalDocumentInput>;

export const PortalDocumentView = z.object({
  id,
  kind: z.enum(["link", "page"]),
  title: z.string(),
  category: DocumentCategory,
  url: z.string().nullable(),
  summary: z.string().nullable(),
  /** Only in the single-document answer and the admin list. */
  body: z.string().nullable().optional(),
  pinned: z.boolean(),
  updatedAt: z.string(),
  updatedByName: z.string().nullable(),
});
export type PortalDocumentView = z.infer<typeof PortalDocumentView>;

// ---------------------------------------------------------------------------
// POR6 Feedback button: becomes a Task with the page and device.

export const FEEDBACK_KINDS = ["idea", "problem", "question"] as const;
export const FeedbackKind = z.enum(FEEDBACK_KINDS);
export const FEEDBACK_KIND_LABELS: Record<(typeof FEEDBACK_KINDS)[number], string> = { idea: "Idea", problem: "Something's wrong", question: "Question" };

export const FeedbackInput = z.object({
  kind: FeedbackKind,
  message: patientSafe(z.string().trim().min(3).max(1000)),
  /** The portal page it was sent from, e.g. "/open-shifts". */
  page: z.string().trim().max(200).regex(/^\/[A-Za-z0-9/_?=&.%-]*$/),
  device: z.object({
    userAgent: z.string().max(400),
    screen: z.string().max(20),
    language: z.string().max(20),
    online: z.boolean(),
    installed: z.boolean(),
  }),
});
export type FeedbackInput = z.infer<typeof FeedbackInput>;

/** "Android 14, Chrome 131" from a user agent; good enough for a support Task. */
export function describeDevice(ua: string): string {
  const os =
    ua.match(/Android [\d.]+/)?.[0] ??
    (/iPhone|iPad/.test(ua) ? `iOS ${(ua.match(/OS (\d+)[_\d]*/)?.[1] ?? "").trim()}`.trim() : null) ??
    (/Mac OS X/.test(ua) ? "macOS" : null) ??
    (/Windows/.test(ua) ? "Windows" : null) ??
    (/Linux/.test(ua) ? "Linux" : null) ??
    "Unknown system";
  const browser =
    (ua.match(/Edg\/(\d+)/) && `Edge ${ua.match(/Edg\/(\d+)/)![1]}`) ||
    (ua.match(/SamsungBrowser\/(\d+)/) && `Samsung Internet ${ua.match(/SamsungBrowser\/(\d+)/)![1]}`) ||
    (ua.match(/Firefox\/(\d+)/) && `Firefox ${ua.match(/Firefox\/(\d+)/)![1]}`) ||
    (ua.match(/Chrome\/(\d+)/) && `Chrome ${ua.match(/Chrome\/(\d+)/)![1]}`) ||
    (ua.includes("Safari") && ua.match(/Version\/(\d+)/) && `Safari ${ua.match(/Version\/(\d+)/)![1]}`) ||
    "unknown browser";
  return `${os}, ${browser}`;
}

export function feedbackTaskText(scribeName: string, input: FeedbackInput): { title: string; details: string } {
  const label = FEEDBACK_KIND_LABELS[input.kind];
  const oneLine = input.message.replace(/\s+/g, " ");
  const title = `Portal feedback (${label.toLowerCase()}) from ${scribeName}: ${oneLine.length > 60 ? `${oneLine.slice(0, 57)}…` : oneLine}`;
  const d = input.device;
  const details = [
    input.message,
    "",
    `Page: ${input.page}`,
    `Device: ${describeDevice(d.userAgent)}, screen ${d.screen}, language ${d.language}${d.installed ? ", installed app" : ", in the browser"}${d.online ? "" : ", offline"}`,
  ].join("\n");
  return { title: title.slice(0, 200), details };
}

// ---------------------------------------------------------------------------
// POR7 Monthly scribe pulse: one anonymous question, results by Division, a minimum group size.

export const PULSE_SCALE = [1, 2, 3, 4, 5] as const;
export const PULSE_LABELS: Record<number, string> = { 1: "Rough", 2: "Not great", 3: "Okay", 4: "Good", 5: "Great" };

export const ScribePulseInput = z.object({ score: z.number().int().min(1).max(5) });

/** "2026-12" for an org-local date. */
export function pulsePeriodOf(date: string): string {
  return date.slice(0, 7);
}

export const MyPulse = z.object({
  questionId: id,
  period: z.string(),
  question: z.string(),
  answered: z.boolean(),
});
export type MyPulse = z.infer<typeof MyPulse>;

export const PulseGroupResult = z.object({
  /** Division id, null = Scribes with no Division, "all" for the whole org row. */
  key: z.string().nullable(),
  name: z.string(),
  responses: z.number(),
  /** Null when fewer than the minimum answered (hidden to keep answers anonymous). */
  average: z.number().nullable(),
  counts: z.array(z.number()).nullable(),
});
export type PulseGroupResult = z.infer<typeof PulseGroupResult>;

export const PulseMonthResult = z.object({
  period: z.string(),
  question: z.string(),
  minGroup: z.number(),
  groups: z.array(PulseGroupResult),
});
export type PulseMonthResult = z.infer<typeof PulseMonthResult>;

/**
 * Tallies to what a manager may see: counts and average only when at least `minGroup` answered.
 * `tallies` maps score (1-5) to count for one group.
 */
export function pulseGroup(key: string | null, name: string, tallies: Partial<Record<number, number>>, minGroup: number): PulseGroupResult {
  const counts = PULSE_SCALE.map((s) => tallies[s] ?? 0);
  const responses = counts.reduce((a, b) => a + b, 0);
  if (responses < minGroup) return { key, name, responses, average: null, counts: null };
  const sum = counts.reduce((a, n, i) => a + n * (i + 1), 0);
  return { key, name, responses, average: Math.round((sum / responses) * 10) / 10, counts };
}

// ---------------------------------------------------------------------------
// POR8 Exit survey: three questions once a Last Day Available is confirmed.

export const EXIT_REASONS = ["school", "new_job", "moving", "schedule", "pay", "workload", "management", "personal", "other"] as const;
export const ExitReason = z.enum(EXIT_REASONS);
export type ExitReason = z.infer<typeof ExitReason>;
export const EXIT_REASON_LABELS: Record<ExitReason, string> = {
  school: "School (medical, PA, nursing or other)",
  new_job: "A new job",
  moving: "Moving away",
  schedule: "Schedule or hours",
  pay: "Pay",
  workload: "Workload",
  management: "Support from managers",
  personal: "Personal reasons",
  other: "Something else",
};

export const ExitSurveyInput = z.discriminatedUnion("declined", [
  z.object({
    declined: z.literal(false),
    reason: ExitReason,
    /** "Would you recommend working here to a friend?" 1-5. */
    recommend: z.number().int().min(1).max(5),
    /** "What one thing should we change?" */
    change: patientSafe(z.string().trim().max(1000)).nullable().optional(),
  }),
  z.object({ declined: z.literal(true) }),
]);
export type ExitSurveyInput = z.infer<typeof ExitSurveyInput>;

/** Days after the Last Day Available the survey still shows. */
export const EXIT_SURVEY_GRACE_DAYS = 14;

/** Should this Scribe see the exit survey today? Confirmed LDA, not past the grace days, not answered. */
export function exitSurveyDue(
  s: { lastDayAvailable: string | null; ldaConfirmedAt: string | null },
  today: string,
  answeredFor: readonly string[],
): boolean {
  if (!s.lastDayAvailable || !s.ldaConfirmedAt) return false;
  if (answeredFor.includes(s.lastDayAvailable)) return false;
  return today <= addDays(s.lastDayAvailable, EXIT_SURVEY_GRACE_DAYS);
}

export const MyExitSurvey = z.object({ due: z.boolean(), lastDayAvailable: isoDate.nullable() });
export type MyExitSurvey = z.infer<typeof MyExitSurvey>;

export const ExitSurveyRow = z.object({
  id,
  scribeId: id,
  scribeName: z.string(),
  lastDayAvailable: isoDate,
  reason: ExitReason,
  recommend: z.number(),
  change: z.string().nullable(),
  createdAt: z.string(),
});
export type ExitSurveyRow = z.infer<typeof ExitSurveyRow>;

export const ExitSurveySummary = z.object({
  answered: z.number(),
  declined: z.number(),
  averageRecommend: z.number().nullable(),
  reasons: z.array(z.object({ reason: ExitReason, count: z.number() })),
  rows: z.array(ExitSurveyRow),
});
export type ExitSurveySummary = z.infer<typeof ExitSurveySummary>;

export function summarizeExitSurveys(rows: ExitSurveyRow[], declined: number): ExitSurveySummary {
  const by = new Map<ExitReason, number>();
  for (const r of rows) by.set(r.reason, (by.get(r.reason) ?? 0) + 1);
  const reasons = [...by].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  const avg = rows.length ? Math.round((rows.reduce((a, r) => a + r.recommend, 0) / rows.length) * 10) / 10 : null;
  return { answered: rows.length, declined, averageRecommend: avg, reasons, rows };
}

// ---------------------------------------------------------------------------
// POR10 My work history

export const WORK_HISTORY_MAX_DAYS = 366;

export const WorkHistoryQuery = z
  .object({ from: isoDate, to: isoDate })
  .refine((q) => q.from <= q.to, "from is after to")
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < WORK_HISTORY_MAX_DAYS, "A year at most");

export const WorkHistoryRow = z.object({
  date: isoDate,
  providerName: z.string(),
  siteName: z.string(),
  start: z.string(),
  end: z.string(),
  scheduledHours: z.number(),
  /** From clock in and out, when there is a punch. */
  clockedHours: z.number().nullable(),
  remote: z.boolean(),
});
export type WorkHistoryRow = z.infer<typeof WorkHistoryRow>;

export const WorkHistory = z.object({
  from: isoDate,
  to: isoDate,
  rows: z.array(WorkHistoryRow),
  totalScheduled: z.number(),
  totalClocked: z.number(),
});
export type WorkHistory = z.infer<typeof WorkHistory>;

export const hoursBetween = (startIso: string, endIso: string): number =>
  Math.max(0, Math.round(((Date.parse(endIso) - Date.parse(startIso)) / 3_600_000) * 100) / 100);

export const WORK_HISTORY_COLUMNS = ["Date", "Provider", "Site", "Start", "End", "Scheduled hours", "Clocked hours", "Remote"] as const;

// ---------------------------------------------------------------------------
// POR11 Profile photo: resized in the browser, stored small in D1 (no R2).

export const PHOTO_SIZE_PX = 256;
/** Base64 characters, about 60 KB of image; a 256 px JPEG at 0.8 is usually 15-30 KB. */
export const PHOTO_MAX_CHARS = 80_000;

export const PhotoInput = z.object({
  dataUrl: z
    .string()
    .max(PHOTO_MAX_CHARS + 30)
    .regex(/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/]+=*$/, "A JPEG, WebP or PNG image"),
});
export type PhotoInput = z.infer<typeof PhotoInput>;

/** The image URL for a Scribe with a photo, or null. `v` busts the browser cache when it changes. */
export function photoUrl(scribeId: string, photoUpdatedAt: string | null | undefined): string | null {
  return photoUpdatedAt ? `/api/photos/${scribeId}?v=${encodeURIComponent(photoUpdatedAt)}` : null;
}

// ---------------------------------------------------------------------------
// POR12 Pay period calendar: pay dates and correction cutoffs.

export const PayCalendarRow = z.object({
  start: isoDate,
  end: isoDate,
  /** Time card corrections due by 11:59 pm on `end` (docs/adr/0018). */
  cutoffAt: z.string(),
  payDate: isoDate,
  current: z.boolean(),
});
export type PayCalendarRow = z.infer<typeof PayCalendarRow>;

/** The current pay period and the next `count - 1`, with cutoff dates and pay dates. */
export function payCalendar(
  today: string,
  rules: { payPeriodAnchor: string; payPeriodDays: number },
  payDayOffset: number,
  count: number,
  cutoff: (end: string) => string,
): PayCalendarRow[] {
  const first = payPeriodOf(today, rules.payPeriodAnchor, rules.payPeriodDays);
  const out: PayCalendarRow[] = [];
  // One period back too, while its pay date hasn't come yet.
  const prevStart = addDays(first.start, -rules.payPeriodDays);
  const prevEnd = addDays(first.start, -1);
  if (addDays(prevEnd, payDayOffset) >= today) out.push({ start: prevStart, end: prevEnd, cutoffAt: cutoff(prevEnd), payDate: addDays(prevEnd, payDayOffset), current: false });
  for (let i = 0; i < count; i++) {
    const start = addDays(first.start, i * rules.payPeriodDays);
    const end = addDays(start, rules.payPeriodDays - 1);
    out.push({ start, end, cutoffAt: cutoff(end), payDate: addDays(end, payDayOffset), current: i === 0 });
  }
  return out;
}

export const PayCalendar = z.object({ periods: z.array(PayCalendarRow), payDayOffset: z.number() });
export type PayCalendar = z.infer<typeof PayCalendar>;
