/**
 * Open Shifts, Shift Requests, Drop Requests and Announcements (GLOSSARY.md "Filling gaps").
 * Owned by workstream: Open shifts, requests and WhatsApp. Pure code shared by web, api and wrappers.
 */
import { z } from "zod";
import { FillMode, RequestStatus } from "./domain";

const id = z.string().min(1);

/** An Open Shift as listed on the board, with the names needed to show and announce it. */
export const OpenShiftView = z.object({
  id,
  providerId: id,
  providerName: z.string(),
  siteId: id,
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  fillMode: FillMode,
  openedAt: z.string().nullable(),
});
export type OpenShiftView = z.infer<typeof OpenShiftView>;

/** A Shift Request as the Admin sees it on the board. */
export const ShiftRequestView = z.object({
  id,
  shiftId: id,
  scribeId: id,
  scribeName: z.string(),
  status: RequestStatus,
  createdAt: z.string(),
});
export type ShiftRequestView = z.infer<typeof ShiftRequestView>;

/** The signed-in Scribe's own Shift Request. */
export const MyShiftRequest = z.object({ id, shiftId: id, status: RequestStatus });
export type MyShiftRequest = z.infer<typeof MyShiftRequest>;

export const DropRequestInput = z.object({
  shiftId: id,
  /** Optional short reason. Never patient information (docs/adr/0004). */
  reason: z.string().trim().max(500).optional(),
});
export type DropRequestInput = z.infer<typeof DropRequestInput>;

export const DropRequestView = z.object({
  id,
  shiftId: id,
  scribeId: id,
  scribeName: z.string(),
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  reason: z.string().nullable(),
  isCallOut: z.boolean(),
  status: RequestStatus,
  createdAt: z.string(),
});
export type DropRequestView = z.infer<typeof DropRequestView>;

/** A Scribe's upcoming assigned Shift, with any pending Drop Request on it. */
export const MyDroppableShift = z.object({
  id,
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  pendingDropId: z.string().nullable(),
});
export type MyDroppableShift = z.infer<typeof MyDroppableShift>;

export const FillModeInput = z.object({ fillMode: FillMode });
export const AnnouncementInput = z.object({ shiftIds: z.array(id).min(1).max(50) });

export const FILL_MODE_LABEL: Record<FillMode, string> = {
  request: "Request",
  first_claim: "First Claim",
};

/** Calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function localDate(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** A Drop Request is a same-day call-out when it is made on the Shift's own day (site time) or later. */
export function isSameDayCallOut(shiftStartsAt: string, now: Date, timeZone: string): boolean {
  return localDate(now, timeZone) >= localDate(shiftStartsAt, timeZone);
}

/** "Mon, Jan 4" */
export function formatShiftDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));
}

/** "8:00 AM" */
export function formatShiftTime(iso: string, timeZone: string): string {
  // Some ICU versions put a narrow no-break space before AM/PM; keep plain spaces for chat apps.
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s/g, " ");
}

/** "Mon, Jan 4 · 8:00 AM – 5:00 PM" */
export function formatShiftWhen(s: { startsAt: string; endsAt: string; siteTimezone: string }): string {
  return `${formatShiftDay(s.startsAt, s.siteTimezone)} · ${formatShiftTime(s.startsAt, s.siteTimezone)} – ${formatShiftTime(s.endsAt, s.siteTimezone)}`;
}

export type AnnouncementShift = Pick<
  OpenShiftView,
  "startsAt" | "endsAt" | "siteTimezone" | "siteName" | "providerName" | "fillMode"
>;

/**
 * The Announcement text the Admin sends to the scribe WhatsApp group (docs/adr/0002).
 * Grouped by Site, in time order. WhatsApp renders *bold*.
 */
export function formatAnnouncement(shifts: AnnouncementShift[], opts: { appUrl?: string; note?: string } = {}): string {
  const sorted = [...shifts].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const bySite = new Map<string, AnnouncementShift[]>();
  for (const s of sorted) bySite.set(s.siteName, [...(bySite.get(s.siteName) ?? []), s]);

  const lines: string[] = [`*Open shifts (${sorted.length})*`];
  for (const [site, list] of bySite) {
    lines.push("", `*${site}*`);
    for (const s of list) {
      const mode = s.fillMode === "first_claim" ? " — first to claim gets it" : "";
      lines.push(`• ${formatShiftWhen(s)} · ${s.providerName}${mode}`);
    }
  }
  if (opts.note?.trim()) lines.push("", opts.note.trim());
  lines.push("", opts.appUrl ? `Request in Scribe Ops: ${opts.appUrl.replace(/\/$/, "")}/open-shifts` : "Request in Scribe Ops.");
  return lines.join("\n");
}

/** Opens WhatsApp with the text ready; the Admin picks the group and taps send. */
export function whatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * Native share bridge. The Android wrapper defines window.ScribeOpsNative.shareText(text)
 * to open the system share sheet (which offers WhatsApp); everywhere else the web app
 * falls back to whatsAppShareUrl.
 */
export interface ScribeOpsNativeBridge {
  shareText?: (text: string) => void | Promise<void>;
}
