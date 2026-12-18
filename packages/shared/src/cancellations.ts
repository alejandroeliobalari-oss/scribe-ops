/**
 * Provider cancellations: a Provider cancelling their clinic, recorded on the Shifts it
 * cancels, with when the Provider told us. "Notice" is how far ahead they told us:
 * Same day (told on the Shift's own day, or after it started), Prior day (the day before),
 * or Advance (two or more days ahead). Days are the Site's local days.
 */
import { z } from "zod";
import { addDays } from "./schedule";
import { localDate } from "./open-shifts";

export const CANCEL_REASONS = ["provider_cancelled", "provider_out", "site_closed", "holiday", "other"] as const;
export const CancelReason = z.enum(CANCEL_REASONS);
export type CancelReason = z.infer<typeof CancelReason>;

export const CANCEL_REASON_LABELS: Record<CancelReason, string> = {
  provider_cancelled: "Provider cancelled clinic",
  provider_out: "Provider out of office",
  site_closed: "Site closed",
  holiday: "Holiday",
  other: "Other",
};

export const NOTICE_KINDS = ["same_day", "prior_day", "advance"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export const NOTICE_LABELS: Record<NoticeKind, string> = {
  same_day: "Same day",
  prior_day: "Prior day",
  advance: "Advance notice",
};

export interface Notice {
  kind: NoticeKind;
  /** Hours between being told and the Shift's start; 0 when told after it started. */
  hours: number;
}

/** How much notice the Provider gave for a Shift starting at startsAt, told at noticeAt. */
export function noticeOf(startsAt: string, noticeAt: string, timeZone: string): Notice {
  const hours = Math.max(0, Math.round(((Date.parse(startsAt) - Date.parse(noticeAt)) / 3_600_000) * 10) / 10);
  const shiftDay = localDate(startsAt, timeZone);
  const toldDay = localDate(noticeAt, timeZone);
  const kind: NoticeKind = toldDay >= shiftDay ? "same_day" : toldDay === addDays(shiftDay, -1) ? "prior_day" : "advance";
  return { kind, hours };
}

/** "Same day, 2 h notice", "Prior day, 18 h notice", "Advance notice, 5 days". */
export function describeNotice(n: Notice): string {
  if (n.kind === "advance") return `${NOTICE_LABELS.advance}, ${Math.max(2, Math.round(n.hours / 24))} days`;
  if (n.hours === 0) return `${NOTICE_LABELS[n.kind]}, after it started`;
  return `${NOTICE_LABELS[n.kind]}, ${n.hours < 10 ? n.hours : Math.round(n.hours)} h notice`;
}

/** One cancelled Shift in the Provider cancellations report. */
export interface ProviderCancellationRow {
  shiftId: string;
  startsAt: string;
  endsAt: string;
  siteTimezone: string;
  providerId: string;
  providerName: string;
  siteName: string;
  scribeName: string | null;
  noticeAt: string | null;
  notice: Notice | null;
  /** Hours of scribe time the cancellation took off the schedule. */
  hours: number;
}

export interface ProviderCancellationTotals {
  providerId: string;
  providerName: string;
  total: number;
  sameDay: number;
  priorDay: number;
  advance: number;
  /** Cancellations with no recorded notice time. */
  unknown: number;
  hours: number;
}

export interface ProviderCancellationsReport {
  from: string;
  to: string;
  rows: ProviderCancellationRow[];
  byProvider: ProviderCancellationTotals[];
  totals: Omit<ProviderCancellationTotals, "providerId" | "providerName">;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Totals per Provider (most cancellations first) and overall. */
export function summarizeProviderCancellations(rows: ProviderCancellationRow[]): Pick<ProviderCancellationsReport, "byProvider" | "totals"> {
  const empty = () => ({ total: 0, sameDay: 0, priorDay: 0, advance: 0, unknown: 0, hours: 0 });
  const totals = empty();
  const by = new Map<string, ProviderCancellationTotals>();
  for (const r of rows) {
    const p = by.get(r.providerId) ?? { providerId: r.providerId, providerName: r.providerName, ...empty() };
    for (const t of [p, totals]) {
      t.total++;
      t.hours = round1(t.hours + r.hours);
      if (!r.notice) t.unknown++;
      else if (r.notice.kind === "same_day") t.sameDay++;
      else if (r.notice.kind === "prior_day") t.priorDay++;
      else t.advance++;
    }
    by.set(r.providerId, p);
  }
  const byProvider = [...by.values()].sort((a, b) => b.total - a.total || b.sameDay - a.sameDay || a.providerName.localeCompare(b.providerName));
  return { byProvider, totals };
}
