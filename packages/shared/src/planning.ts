/**
 * Scheduling and calendar, round two (workstream 1, docs/adr/0025): the pre-publish check,
 * change-only publish notices, regular schedule health, the departure planner, suggested
 * regular schedules, the coverage year view, day notes and the daily ops log, virtual (remote)
 * Shifts and Provider start and end dates. The rules here are pure; the API loads the rows.
 */
import { z } from "zod";
import { closureCovers, type ClosureLike } from "./calendar";
import { localDate } from "./open-shifts";
import { patientSafe } from "./patient-info";
import { addDays, describeRepeat, localTime, patternMatcher, startOfWeek, weekdayOf, type PatternLike } from "./schedule";
import { shiftWarnings, type ScheduleSettings, type ShiftWarning, type ShiftWarningKind, type WarningShift } from "./activity";
import { dateFormat } from "./intl";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Shared formatting

/** "Mon Jan 5" for a date string. */
export function shortDay(date: string): string {
  return dateFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`)).replace(",", "");
}

/** "8:00 AM" for "08:00". */
export function clock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

/** "Mon Jan 5, 8:00 AM–4:00 PM" in the Shift's own timezone. */
export function describeShiftTime(s: { startsAt: string; endsAt: string; tz: string }): string {
  return `${shortDay(localDate(s.startsAt, s.tz))}, ${clock(localTime(s.startsAt, s.tz))}–${clock(localTime(s.endsAt, s.tz))}`;
}

// ---------------------------------------------------------------------------
// SCH1 Pre-publish check

export type PrePublishKind = ShiftWarningKind | "untrained" | "avoid";

export const PRE_PUBLISH_LABELS: Record<PrePublishKind, string> = {
  conflict: "Double bookings",
  time_off: "Time off",
  after_last_day: "After last day",
  overtime_week: "Overtime (week)",
  overtime_day: "Overtime (day)",
  travel: "Travel time",
  closed: "Closed days",
  unavailable: "Usually unavailable",
  needs: "Language or gender preference",
  rule_warn: "Shift rules",
  rule_block: "Shift rules (hard block)",
  untrained: "Not trained at the site",
  avoid: "Do-not-pair",
};

/** A draft Shift as the check sees it. */
export interface CheckShift extends WarningShift {
  scribeId: string | null;
  scribeName: string | null;
  providerId: string;
  providerName: string;
  siteId: string;
  siteName: string;
  remote: boolean;
}

export interface PrePublishIssue {
  shiftId: string;
  /** Site-local date. */
  date: string;
  /** "Dr. Lee at Main Clinic, Mon Jan 5, 8:00 AM–4:00 PM". */
  shift: string;
  scribeId: string | null;
  scribeName: string | null;
  kind: PrePublishKind;
  message: string;
}

export interface PrePublishReport {
  through: string;
  drafts: number;
  /** Draft Shifts with no Scribe: they go up for pickup when published. */
  open: number;
  issues: PrePublishIssue[];
  counts: Partial<Record<PrePublishKind, number>>;
}

export interface PrePublishInput {
  through: string;
  drafts: CheckShift[];
  /** Every assigned, not-cancelled Shift of the Scribes involved around the range (drafts included). */
  assigned: (WarningShift & { scribeId: string })[];
  timeOff: Map<string, { startDate: string; endDate: string }[]>;
  lastDay: Map<string, string | null>;
  /** "scribeId|siteId" for every Site Training. */
  trained: Set<string>;
  /** "providerId|scribeId" for every do-not-pair (avoid) pair. */
  avoid: Set<string>;
  closures: ClosureLike[];
  limits: ScheduleSettings;
  /** Shift rules each assigned draft breaks (docs/adr/0064), by Shift id. */
  rules?: Map<string, ShiftWarning[]>;
}

/**
 * One report across every draft Shift before Publish: the Shift Warnings each assigned draft
 * would show (double bookings, time off, overtime...), plus Site Training and do-not-pair.
 * Virtual (remote) Shifts need no Site Training.
 */
export function prePublishCheck(input: PrePublishInput): PrePublishReport {
  const byScribe = new Map<string, WarningShift[]>();
  for (const s of input.assigned) byScribe.set(s.scribeId, [...(byScribe.get(s.scribeId) ?? []), s]);
  const issues: PrePublishIssue[] = [];
  for (const s of input.drafts) {
    const date = localDate(s.startsAt, s.timezone);
    const shift = `${s.providerName} at ${s.siteName}, ${describeShiftTime({ ...s, tz: s.timezone })}`;
    const add = (kind: PrePublishKind, message: string) => issues.push({ shiftId: s.id, date, shift, scribeId: s.scribeId, scribeName: s.scribeName, kind, message });
    for (const c of input.closures) {
      if (closureCovers(c, { date, siteId: s.siteId, providerId: s.providerId })) {
        add("closed", "A holiday or closure covers this day");
        break;
      }
    }
    if (!s.scribeId) continue;
    const warnings: ShiftWarning[] = shiftWarnings({
      candidate: s,
      otherShifts: byScribe.get(s.scribeId) ?? [],
      timeOff: input.timeOff.get(s.scribeId) ?? [],
      lastDayAvailable: input.lastDay.get(s.scribeId) ?? null,
      limits: input.limits,
    });
    for (const w of warnings) add(w.kind, w.message);
    for (const w of input.rules?.get(s.id) ?? []) add(w.kind, w.message);
    if (!s.remote && !input.trained.has(`${s.scribeId}|${s.siteId}`)) add("untrained", `${s.scribeName ?? "The scribe"} has no site training for ${s.siteName}`);
    if (input.avoid.has(`${s.providerId}|${s.scribeId}`)) add("avoid", `${s.providerName} asked not to work with ${s.scribeName ?? "this scribe"}`);
  }
  issues.sort((a, b) => a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift));
  const counts: Partial<Record<PrePublishKind, number>> = {};
  for (const i of issues) counts[i.kind] = (counts[i.kind] ?? 0) + 1;
  return { through: input.through, drafts: input.drafts.length, open: input.drafts.filter((s) => !s.scribeId).length, issues, counts };
}

// ---------------------------------------------------------------------------
// SCH2 Tell each scribe only what changed

/** One Shift as a Scribe was told about it at a publish. */
export interface SnapShift {
  id: string;
  startsAt: string;
  endsAt: string;
  siteId: string;
  providerId: string;
  tz: string;
}

export interface ScheduleChange {
  added: SnapShift[];
  removed: SnapShift[];
  changed: { before: SnapShift; after: SnapShift }[];
}

/**
 * What changed for one Scribe since their last publish snapshot: Shifts they now have that they
 * weren't told about, Shifts that moved (time or Site), and Shifts taken off. Only Shifts that
 * haven't started yet count.
 */
export function scheduleDiff(before: readonly SnapShift[], after: readonly SnapShift[], nowIso: string): ScheduleChange {
  const future = (s: SnapShift) => s.startsAt > nowIso;
  const was = new Map(before.filter(future).map((s) => [s.id, s]));
  const out: ScheduleChange = { added: [], removed: [], changed: [] };
  const seen = new Set<string>();
  for (const s of after.filter(future)) {
    seen.add(s.id);
    const b = was.get(s.id);
    if (!b) out.added.push(s);
    else if (b.startsAt !== s.startsAt || b.endsAt !== s.endsAt || b.siteId !== s.siteId || b.providerId !== s.providerId) out.changed.push({ before: b, after: s });
  }
  for (const b of was.values()) if (!seen.has(b.id)) out.removed.push(b);
  const byStart = (a: SnapShift, b: SnapShift) => a.startsAt.localeCompare(b.startsAt);
  out.added.sort(byStart);
  out.removed.sort(byStart);
  out.changed.sort((a, b) => byStart(a.after, b.after));
  return out;
}

export const isEmptyChange = (c: ScheduleChange) => !c.added.length && !c.removed.length && !c.changed.length;

/** The one notice a Scribe gets about what changed. Names come from `name(siteId)`. */
export function describeChange(c: ScheduleChange, opts: { through: string; siteName: (id: string) => string }): { title: string; body: string } {
  const list = (items: string[]) => (items.length > 3 ? `${items.slice(0, 3).join("; ")} and ${items.length - 3} more` : items.join("; "));
  const parts: string[] = [];
  if (c.added.length) parts.push(`New: ${list(c.added.map((s) => `${describeShiftTime(s)} at ${opts.siteName(s.siteId)}`))}.`);
  if (c.changed.length) {
    parts.push(
      `Changed: ${list(
        c.changed.map(({ before, after }) => {
          const site = before.siteId !== after.siteId ? ` at ${opts.siteName(after.siteId)}` : "";
          const day = localDate(before.startsAt, before.tz);
          const now = localDate(after.startsAt, after.tz) === day ? describeShiftTime(after).split(", ")[1] : describeShiftTime(after);
          return `${shortDay(day)} is now ${now}${site}`;
        }),
      )}.`,
    );
  }
  if (c.removed.length) parts.push(`Removed: ${list(c.removed.map((s) => describeShiftTime(s)))}.`);
  const onlyNew = !c.changed.length && !c.removed.length;
  const n = c.added.length;
  const title = onlyNew
    ? `${n} new ${n === 1 ? "shift" : "shifts"} on your schedule through ${shortDay(opts.through).replace(/^\w+ /, "")}`
    : "Your schedule changed";
  return { title, body: parts.join(" ") };
}

// ---------------------------------------------------------------------------
// SCH4 Regular schedule health (and PRO5 Provider start and end dates)

export const HEALTH_KINDS = ["leaving", "untrained", "time_off", "provider_ending", "provider_starting", "past_provider_end"] as const;
export type HealthKind = (typeof HEALTH_KINDS)[number];

export interface HealthPattern extends PatternLike {
  id: string;
  providerId: string;
  providerName: string;
  siteId: string;
  siteName: string;
  scribeId: string | null;
  scribeName: string | null;
  remote: boolean;
}

export interface HealthIssue {
  kind: HealthKind;
  /** The pattern, or null for a Provider-level item. */
  patternId: string | null;
  providerId: string;
  providerName: string;
  /** "Dr. Lee at Main Clinic: Mon, Wed 8:00 AM–4:00 PM". */
  subject: string;
  scribeId: string | null;
  scribeName: string | null;
  message: string;
}

export interface HealthInput {
  today: string;
  patterns: HealthPattern[];
  scribes: Map<string, { lastDayAvailable: string | null; ldaConfirmed: boolean }>;
  trained: Set<string>;
  timeOff: Map<string, { startDate: string; endDate: string }[]>;
  providers: { id: string; name: string; startDate: string | null; endDate: string | null; trainedScribes: number }[];
}

/** First and last day of the month after `today`'s. */
export function nextMonthRange(today: string): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const from = `${ny}-${String(nm).padStart(2, "0")}-01`;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return { from, to: `${from.slice(0, 8)}${String(last).padStart(2, "0")}` };
}

/** Site-local dates a pattern has a Shift on, from..to. */
export function patternDates(p: PatternLike, from: string, to: string): string[] {
  const out: string[] = [];
  const start = p.validFrom > from ? p.validFrom : from;
  const end = p.validUntil && p.validUntil < to ? p.validUntil : to;
  const matches = patternMatcher(p);
  for (let d = start; d <= end; d = addDays(d, 1)) if (matches(d)) out.push(d);
  return out;
}

export const patternSubject = (p: Pick<HealthPattern, "providerName" | "siteName" | "startTime" | "endTime"> & PatternLike) =>
  `${p.providerName} at ${p.siteName}: ${describeRepeat(p)} ${clock(p.startTime)}–${clock(p.endTime)}`;

/**
 * Regular schedules that will go wrong: the regular Scribe leaves before the schedule ends,
 * isn't trained at the Site, or has time off on most of next month's days. With Provider dates,
 * also Providers starting or ending in the next 30 days and schedules that run past the end.
 */
export function scheduleHealth(input: HealthInput): HealthIssue[] {
  const out: HealthIssue[] = [];
  const next = nextMonthRange(input.today);
  const active = input.patterns.filter((p) => !p.validUntil || p.validUntil >= input.today);
  const providerEnd = new Map(input.providers.map((p) => [p.id, p.endDate]));
  for (const p of active) {
    const subject = patternSubject(p);
    const base = { patternId: p.id, providerId: p.providerId, providerName: p.providerName, subject, scribeId: p.scribeId, scribeName: p.scribeName };
    const end = providerEnd.get(p.providerId);
    if (end && (!p.validUntil || p.validUntil > end)) {
      out.push({ ...base, kind: "past_provider_end", message: `${p.providerName} ends ${shortDay(end)}; no shifts are made after that` });
    }
    if (!p.scribeId) continue;
    const s = input.scribes.get(p.scribeId);
    const lda = s?.lastDayAvailable;
    if (lda && lda >= input.today && (!p.validUntil || p.validUntil > lda)) {
      out.push({ ...base, kind: "leaving", message: `${p.scribeName ?? "The regular scribe"}'s last day is ${shortDay(lda)}${s?.ldaConfirmed ? "" : " (not confirmed yet)"}` });
    }
    if (!p.remote && !input.trained.has(`${p.scribeId}|${p.siteId}`)) {
      out.push({ ...base, kind: "untrained", message: `${p.scribeName ?? "The regular scribe"} has no site training for ${p.siteName}` });
    }
    const days = patternDates(p, next.from, next.to);
    if (days.length >= 2) {
      const off = input.timeOff.get(p.scribeId) ?? [];
      const covered = days.filter((d) => off.some((o) => o.startDate <= d && d <= o.endDate)).length;
      if (covered / days.length > 0.5) {
        out.push({ ...base, kind: "time_off", message: `${p.scribeName ?? "The regular scribe"} is off ${covered} of ${days.length} days next month` });
      }
    }
  }
  const soon = addDays(input.today, 30);
  for (const pr of input.providers) {
    const base = { patternId: null, providerId: pr.id, providerName: pr.name, subject: pr.name, scribeId: null, scribeName: null };
    if (pr.startDate && pr.startDate >= input.today && pr.startDate <= soon) {
      const mine = input.patterns.filter((p) => p.providerId === pr.id);
      const noScribe = mine.filter((p) => !p.scribeId).length;
      const bits = [`${pr.trainedScribes} ${pr.trainedScribes === 1 ? "scribe is" : "scribes are"} trained at their sites`];
      if (!mine.length) bits.push("no regular schedule yet");
      else if (noScribe) bits.push(`${noScribe} regular ${noScribe === 1 ? "schedule has" : "schedules have"} no scribe`);
      out.push({ ...base, kind: "provider_starting", message: `Starts ${shortDay(pr.startDate)}: ${bits.join(", ")}` });
    }
    if (pr.endDate && pr.endDate >= input.today && pr.endDate <= soon) {
      out.push({ ...base, kind: "provider_ending", message: `Last day ${shortDay(pr.endDate)}: regular scribes are told 14 days before` });
    }
  }
  return out;
}

/** Provider dates (PRO5): whether a Provider works on a date. */
export function providerWorksOn(p: { startDate: string | null; endDate: string | null } | undefined, date: string): boolean {
  if (!p) return true;
  return (!p.startDate || date >= p.startDate) && (!p.endDate || date <= p.endDate);
}

export const ProviderDatesInput = z
  .object({ startDate: isoDate.nullable(), endDate: isoDate.nullable() })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { message: "The end date must be on or after the start date.", path: ["endDate"] });
export type ProviderDatesInput = z.infer<typeof ProviderDatesInput>;

// ---------------------------------------------------------------------------
// SCH5 Departure replacement planner

export interface ReplacementProposal {
  scribeId: string;
  name: string;
  reasons: string[];
  warnings: ShiftWarning[];
}

export interface DeparturePattern {
  patternId: string;
  subject: string;
  /** First day the departing Scribe can't work it (the day after their last day). */
  from: string;
  /** The first Shift date after the last day, or null when it never comes. */
  nextDate: string | null;
  proposal: ReplacementProposal | null;
  /** Other good candidates, best first. */
  alternatives: { scribeId: string; name: string }[];
}

export interface DeparturePlan {
  scribeId: string;
  name: string;
  lastDayAvailable: string;
  confirmed: boolean;
  patterns: DeparturePattern[];
}

export const ApplyReplacementInput = z.object({
  patternId: z.string().min(1),
  /** The new regular Scribe; null leaves the schedule's Shifts open after the last day. */
  scribeId: z.string().min(1).nullable(),
});
export type ApplyReplacementInput = z.infer<typeof ApplyReplacementInput>;

// ---------------------------------------------------------------------------
// SCH8 Suggest a regular schedule

export interface OneOffShift {
  id: string;
  providerId: string;
  providerName: string;
  siteId: string;
  siteName: string;
  scribeId: string | null;
  scribeName: string | null;
  startsAt: string;
  endsAt: string;
  tz: string;
  remote: boolean;
}

export interface PatternSuggestion {
  /** providerId|siteId|weekday|start|end. */
  key: string;
  providerId: string;
  providerName: string;
  siteId: string;
  siteName: string;
  weekday: number;
  startTime: string;
  endTime: string;
  /** The weekly run of dates that suggested it (3 or more, 7 days apart). */
  dates: string[];
  scribeId: string | null;
  scribeName: string | null;
  /** The regular schedule would start on this date. */
  validFrom: string;
  /** One-off Shifts on or after validFrom that the regular schedule takes over. */
  shiftIds: string[];
  remote: boolean;
  /** "Dr. Lee at Main Clinic: Tue 8:00 AM–4:00 PM". */
  subject: string;
}

/** Min weekly repeats before a one-off Shift looks like a regular schedule. */
export const SUGGEST_MIN_WEEKS = 3;

/**
 * One-off Shifts (no regular schedule) for the same Provider, Site, weekday and times in 3 or
 * more weeks in a row suggest a regular schedule. Skips ones an active pattern already covers
 * and ones a manager dismissed. The suggested regular Scribe is whoever worked at least half.
 */
export function suggestPatterns(
  shifts: OneOffShift[],
  patterns: { providerId: string; siteId: string; weekdays: number[]; startTime: string; endTime: string; validUntil: string | null }[],
  today: string,
  dismissed: ReadonlySet<string> = new Set(),
): PatternSuggestion[] {
  const groups = new Map<string, { s: OneOffShift; date: string }[]>();
  for (const s of shifts) {
    const date = localDate(s.startsAt, s.tz);
    const key = `${s.providerId}|${s.siteId}|${weekdayOf(date)}|${localTime(s.startsAt, s.tz)}|${localTime(s.endsAt, s.tz)}`;
    groups.set(key, [...(groups.get(key) ?? []), { s, date }]);
  }
  const out: PatternSuggestion[] = [];
  for (const [key, list] of groups) {
    if (dismissed.has(key)) continue;
    const [providerId, siteId, wd, startTime, endTime] = key.split("|") as [string, string, string, string, string];
    const weekday = Number(wd);
    const covered = patterns.some(
      (p) => p.providerId === providerId && p.siteId === siteId && p.weekdays.includes(weekday) && p.startTime === startTime && p.endTime === endTime && (!p.validUntil || p.validUntil >= today),
    );
    if (covered) continue;
    const dates = [...new Set(list.map((x) => x.date))].sort();
    // Longest run of dates 7 days apart.
    let best: string[] = [];
    let run: string[] = [];
    for (const d of dates) {
      run = run.length && addDays(run[run.length - 1]!, 7) === d ? [...run, d] : [d];
      if (run.length > best.length) best = run;
    }
    if (best.length < SUGGEST_MIN_WEEKS) continue;
    // A run that ended over 3 weeks ago is history, not a schedule.
    if (addDays(best[best.length - 1]!, 21) < today) continue;
    const inRun = list.filter((x) => best.includes(x.date));
    const counts = new Map<string, number>();
    for (const x of inRun) if (x.s.scribeId) counts.set(x.s.scribeId, (counts.get(x.s.scribeId) ?? 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1])[0];
    const regular = top && top[1] * 2 >= inRun.length ? inRun.find((x) => x.s.scribeId === top[0])!.s : null;
    const validFrom = addDays(today, (weekday - weekdayOf(today) + 7) % 7);
    const first = list[0]!.s;
    out.push({
      key,
      providerId,
      providerName: first.providerName,
      siteId,
      siteName: first.siteName,
      weekday,
      startTime,
      endTime,
      dates: best,
      scribeId: regular?.scribeId ?? null,
      scribeName: regular?.scribeName ?? null,
      validFrom,
      shiftIds: list.filter((x) => x.date >= validFrom).map((x) => x.s.id),
      remote: inRun.every((x) => x.s.remote),
      subject: patternSubject({ providerName: first.providerName, siteName: first.siteName, startTime, endTime, weekdays: [weekday], validFrom, validUntil: null }),
    });
  }
  return out.sort((a, b) => a.providerName.localeCompare(b.providerName) || a.weekday - b.weekday);
}

export const AcceptSuggestionInput = z.object({
  key: z.string().min(1).max(200),
  /** Override the suggested regular Scribe; null = open Shifts. Omitted = the suggestion's. */
  scribeId: z.string().min(1).nullable().optional(),
});
export type AcceptSuggestionInput = z.infer<typeof AcceptSuggestionInput>;

// ---------------------------------------------------------------------------
// SCH10 Coverage year view

export interface YearCoverageCell {
  /** Shifts that week (not cancelled). */
  total: number;
  /** Of them, with a Scribe. */
  assigned: number;
}

export interface YearCoverage {
  year: number;
  /** Monday of each week shown (calendar weeks start Monday). */
  weeks: string[];
  providers: { id: string; name: string; divisionId: string | null; cells: Record<string, YearCoverageCell> }[];
}

/** The Mondays of every week that has a day in `year`. */
export function weeksOfYear(year: number): string[] {
  const out: string[] = [];
  for (let w = startOfWeek(`${year}-01-01`); w <= `${year}-12-31`; w = addDays(w, 7)) out.push(w);
  return out;
}

export type CoverageBand = "none" | "full" | "high" | "mid" | "low";

/** Full = every Shift covered; high = 90%+; mid = 70%+; low = under 70%. */
export function coverageBand(c: YearCoverageCell | undefined): CoverageBand {
  if (!c || !c.total) return "none";
  const r = c.assigned / c.total;
  return r >= 1 ? "full" : r >= 0.9 ? "high" : r >= 0.7 ? "mid" : "low";
}

// ---------------------------------------------------------------------------
// SCH9 Day notes and COM4 Daily ops log

export const DAY_NOTE_MAX = 1000;
export const OPS_LOG_MAX = 500;

/** Saves the day note for everyone (divisionId "") or one Division; an empty body removes it. */
export const DayNoteInput = z.object({
  date: isoDate,
  divisionId: z.string().max(60),
  body: patientSafe(z.string().trim().max(DAY_NOTE_MAX)),
});
export type DayNoteInput = z.infer<typeof DayNoteInput>;

/** Adds an entry to a Division's ops log for a day. */
export const OpsLogInput = z.object({
  date: isoDate,
  divisionId: z.string().min(1).max(60),
  body: patientSafe(z.string().trim().min(1, "Write something first.").max(OPS_LOG_MAX)),
});
export type OpsLogInput = z.infer<typeof OpsLogInput>;

export interface DayNoteView {
  id: string;
  date: string;
  /** "" = every Division. */
  divisionId: string;
  divisionName: string | null;
  kind: "note" | "log";
  body: string;
  authorName: string;
  createdAt: string;
  updatedAt: string | null;
  /** The viewer may edit or delete it. */
  canEdit: boolean;
}

export interface DayNotesResult {
  notes: DayNoteView[];
  /** Divisions the viewer sees, and whether they may write in each. */
  divisions: { id: string; name: string; canWrite: boolean }[];
  /** May write the note for everyone (senior roles). */
  canWriteEveryone: boolean;
}

// ---------------------------------------------------------------------------
// SCH11 Calendar keyboard shortcuts

export const CALENDAR_SHORTCUTS: { keys: string; does: string }[] = [
  { keys: "N", does: "New shift on the day shown" },
  { keys: "← →", does: "Previous or next week (or day), when no shift has focus" },
  { keys: "T", does: "Go to today" },
  { keys: "D / W / M / L / Y", does: "Day, Week, Month, Timeline or Year view" },
  { keys: "Arrows", does: "Move between shifts once one has focus (Tab to a shift first)" },
  { keys: "Enter", does: "Open the shift that has focus" },
  { keys: "A", does: "Assign the shift that has focus" },
  { keys: "M", does: "Pick up the shift that has focus to move it: arrows choose the day, Enter drops, Esc cancels" },
  { keys: "O", does: "Show only open shifts, or all again" },
  { keys: "S", does: "Start or stop selecting shifts (shift-click selects a range)" },
  { keys: "Esc", does: "Stop selecting" },
  { keys: "?", does: "Show these shortcuts" },
];

/** How far apart two instants are, in whole days (for tests and the planner). */
export const daysApart = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
