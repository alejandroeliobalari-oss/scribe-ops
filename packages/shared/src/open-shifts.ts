/**
 * Open Shifts, Shift Requests, Drop Requests and Announcements (GLOSSARY.md "Filling gaps").
 * Owned by workstream: Open shifts, requests and WhatsApp. Pure code shared by web, api and wrappers.
 */
import { z } from "zod";
import { describeIncentive, FillMode, formatIncentive, RequestStatus } from "./domain";
import { ShiftWarning } from "./activity";
import { OpenReason } from "./shift-tools";
import { ForYou } from "./portal-round3";

const id = z.string().min(1);

/**
 * What a Scribe needs to know before taking a Shift, beyond when and where: the Provider's
 * language and gender preference (information only, docs/adr/0012), and for a Shift posted for
 * time off, the poster's Personal Incentive and notes.
 */
export const ShiftDetails = z.object({
  /** Effective: the Shift's own, else the Provider's. */
  language: z.string().nullable(),
  genderPreference: z.enum(["female", "male"]).nullable(),
  /** Paid by the posting Scribe personally, not the company. */
  personalIncentiveCents: z.number().nullable(),
  postNote: z.string().nullable(),
  /** Posted to cover the poster's Time Off Request: taking it is immediate, no approval. */
  forTimeOff: z.boolean(),
});
export type ShiftDetails = z.infer<typeof ShiftDetails>;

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
  /** Shift Incentive in cents, and its note. */
  incentiveCents: z.number().nullable(),
  incentiveNote: z.string().nullable(),
  precharted: z.boolean(),
  /** Virtual (remote) Shift (SCH6). */
  remote: z.boolean().optional(),
  /** Set for a Posted Shift: still assigned to this Scribe until someone takes it. */
  postedBy: z.object({ scribeId: id, name: z.string() }).nullable(),
  /** Advance time off: the Chief Scribe responsible for finding coverage. */
  coverageOwner: z.string().nullable(),
  /** Why it's open (OPE7, managers only). */
  openReason: OpenReason.optional(),
  /** Scribes on its Pickup Waitlist (OPE6, managers only). */
  waitlist: z.number().optional(),
}).merge(ShiftDetails);
export type OpenShiftView = z.infer<typeof OpenShiftView>;

/** A Shift Request as the Admin sees it on the board. */
export const ShiftRequestView = z.object({
  id,
  shiftId: id,
  scribeId: id,
  scribeName: z.string(),
  status: RequestStatus,
  createdAt: z.string(),
  /** Conflicts, time off and overtime if this Scribe got the Shift. */
  warnings: z.array(ShiftWarning).default([]),
  /** Partial Pickup (OPE11): the part the Scribe offers to take; null = the whole Shift. */
  part: z.object({ startsAt: z.string(), endsAt: z.string() }).nullable().optional(),
});
export type ShiftRequestView = z.infer<typeof ShiftRequestView>;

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

/** Scribe portal: one of the signed-in Scribe's own Shifts. */
export const PortalShift = z.object({
  id,
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  status: z.enum(["assigned", "open", "cancelled"]),
  /** Set while the Scribe has Posted this Shift for others to take. */
  postedAt: z.string().nullable(),
  incentiveCents: z.number().nullable(),
  incentiveNote: z.string().nullable(),
  precharted: z.boolean(),
  /** Virtual (remote) Shift (SCH6). */
  remote: z.boolean().optional(),
  /** The Time Off Request this Shift is posted for, if any. */
  timeOff: z.object({ id, status: z.enum(["finding_coverage", "pending_leave", "approved", "withdrawn", "denied"]) }).nullable(),
  /** POR16: other Scribes working at the same Site that day (names only). */
  coworkers: z.array(z.string()).optional(),
  /** Directions (SCR4, docs/adr/0049): the Site's address, parking and badge notes. */
  siteAddress: z.string().nullable().optional(),
  siteParking: z.string().nullable().optional(),
  siteBadge: z.string().nullable().optional(),
}).merge(ShiftDetails);
export type PortalShift = z.infer<typeof PortalShift>;

/** Scribe portal: a Shift the Scribe could take, either an Open Shift or another Scribe's Posted Shift. */
export const PortalPickup = OpenShiftView.extend({
  myRequest: z.object({ id, status: RequestStatus }).nullable(),
  /** What taking it would mean for me: a conflict blocks it; overtime and time off only warn. */
  warnings: z.array(ShiftWarning).default([]),
  /** Pickup Waitlist (OPE6): I'm waitlisted and it's mine to take first until this time. */
  firstChanceUntil: z.string().nullable().optional(),
  /** I follow its Provider or Site (OPE5). */
  followed: z.boolean().optional(),
  /** Miles from my home ZIP to the Site (PRT7); null without a saved ZIP or for remote Shifts. */
  commuteMiles: z.number().nullable().optional(),
  /** Shifts for you (SCR1, docs/adr/0049): score and short reasons for the For you order. */
  forYou: ForYou.optional(),
});
export type PortalPickup = z.infer<typeof PortalPickup>;

/** Why a Scribe can't pick up shifts right now, or null when they can (scribe portal). */
export type PickupBlock = "in_training" | "on_probation" | "inactive";
export function pickupBlock(s: { active: boolean; soloFrom: string | null; onProbation: boolean }, today: string): PickupBlock | null {
  if (!s.active) return "inactive";
  if (s.onProbation) return "on_probation";
  if (s.soloFrom && s.soloFrom > today) return "in_training";
  return null;
}

export const PortalPickups = z.object({
  /** Set when the Scribe can't pick up shifts; the list is then empty. */
  blocked: z.enum(["in_training", "on_probation", "inactive"]).nullable(),
  /** First solo day, shown to a Scribe In Training. */
  soloFrom: z.string().nullable(),
  shifts: z.array(PortalPickup),
});
export type PortalPickups = z.infer<typeof PortalPickups>;

export const FillModeInput = z.object({ fillMode: FillMode });
export const AnnouncementInput = z.object({ shiftIds: z.array(id).min(1).max(50) });

/** The one name for each fill mode (docs/design/words.md). */
export const FILL_MODE_LABEL: Record<FillMode, string> = {
  request: "Scribes ask",
  first_claim: "First to claim",
};

/** The one description for each fill mode, shown beside or under its name. */
export const FILL_MODE_HINT: Record<FillMode, string> = {
  request: "You choose from the scribes who ask.",
  first_claim: "The first eligible scribe to claim it gets it.",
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
> &
  Partial<Pick<OpenShiftView, "incentiveCents" | "incentiveNote" | "precharted" | "remote" | "language" | "genderPreference" | "personalIncentiveCents" | "postNote">> & {
    postedBy?: { name: string } | null;
  };

const GENDER_TEXT = { female: "prefers a female scribe", male: "prefers a male scribe" } as const;

/**
 * " · 💵 +$50 bonus · 🤝 $20 paid personally by Sam · precharted · 🗣 Spanish · prefers a female scribe"
 * for a one-line shift description. A Personal Incentive is the posting Scribe's own money and
 * never reads like a company bonus.
 */
export function shiftPerks(s: {
  incentiveCents?: number | null;
  incentiveNote?: string | null;
  precharted?: boolean;
  remote?: boolean;
  personalIncentiveCents?: number | null;
  personalFrom?: string | null;
  language?: string | null;
  genderPreference?: "female" | "male" | null;
}): string {
  const bonus = describeIncentive({ incentiveCents: s.incentiveCents ?? null, incentiveNote: s.incentiveNote });
  const personal = s.personalIncentiveCents
    ? `🤝 ${formatIncentive(s.personalIncentiveCents)} paid personally${s.personalFrom ? ` by ${s.personalFrom}` : ""}`
    : null;
  return [
    bonus ? `💵 ${bonus}` : null,
    personal,
    s.precharted ? "precharted" : null,
    s.remote ? "🏠 remote" : null,
    s.language ? `🗣 ${s.language}` : null,
    s.genderPreference ? GENDER_TEXT[s.genderPreference] : null,
  ]
    .filter(Boolean)
    .map((x) => ` · ${x}`)
    .join("");
}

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
      lines.push(`• ${formatShiftWhen(s)} · ${s.providerName}${shiftPerks({ ...s, personalFrom: s.postedBy?.name })}${mode}`);
      if (s.postNote) lines.push(`  _${s.postNote}_`);
    }
  }
  if (opts.note?.trim()) lines.push("", opts.note.trim());
  lines.push("", opts.appUrl ? `Request in Roster: ${opts.appUrl.replace(/\/$/, "")}/open-shifts` : "Request in Roster.");
  return lines.join("\n");
}

/**
 * What a Scribe posts in the group chat to find coverage for Short Notice time off
 * (docs/adr/0012): their uncovered Shifts with notes, Personal Incentives and preferences.
 */
export function formatTimeOffPost(
  shifts: (Pick<OpenShiftView, "startsAt" | "endsAt" | "siteTimezone" | "siteName" | "providerName"> &
    Partial<Pick<OpenShiftView, "incentiveCents" | "incentiveNote" | "precharted" | "language" | "genderPreference" | "personalIncentiveCents" | "postNote">>)[],
  opts: { scribeName: string; appUrl?: string },
): string {
  const sorted = [...shifts].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const lines = [`*${opts.scribeName} needs coverage (${sorted.length} shift${sorted.length === 1 ? "" : "s"})*`];
  for (const s of sorted) {
    lines.push(`• ${formatShiftWhen(s)} · ${s.providerName} · ${s.siteName}${shiftPerks({ ...s, personalFrom: opts.scribeName })}`);
    if (s.postNote) lines.push(`  _${s.postNote}_`);
  }
  lines.push("", opts.appUrl ? `Take it in Roster: ${opts.appUrl.replace(/\/$/, "")}/open-shifts` : "Take it in Roster under Pick up.");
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
