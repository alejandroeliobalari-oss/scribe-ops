/**
 * The provider portal (docs/adr/0051): Providers and their clinic team (MAs, nurses, front desk,
 * clinic coordinators) sign in with a one-time email link and see, for the Providers they are
 * linked to only:
 *
 * - My schedule: the next 14 days of clinic Shifts, who is scribing (or that we're finding cover),
 *   and the Scribes' upcoming time off, pending or approved, never with a reason.
 * - My scribes: the Provider's regular Scribes with photo, full name, work email and work phone
 *   (hidden when the Scribe hid their phone in the scribe portal).
 * - Requests: extra coverage, "I'm off", schedule or scribe changes, training help. Each one is a
 *   Task for the Provider's Chief Scribe; the sender sees its status and the reply.
 * - Feedback: a concern (goes to the Client's Concerns list) or a compliment (a shout-out the
 *   Scribe sees).
 *
 * Only the Senior Account Manager and Senior Chief Scribes invite and remove Provider logins
 * (Ale, 2026-12-19). Never pay, attendance, points, personal contacts or patient information.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

/** Days of schedule a Provider login sees, today included. */
export const PROVIDER_SCHEDULE_DAYS = 14;
/** How long an email sign-in link works. */
export const SIGN_IN_LINK_MINUTES = 30;
/** Days back that count toward "regular scribe" on My scribes. */
export const REGULAR_SCRIBE_DAYS = 90;
/** Business days a Chief has to answer a request (the Task's due date). */
export const PROVIDER_REQUEST_DUE_DAYS = 2;

// ---------------------------------------------------------------------------
// Logins (managed by senior roles on the Providers page).

export const ProviderLoginInput = z.object({
  name: z.string().trim().min(1, "Add their name.").max(120),
  email: z.string().trim().toLowerCase().email("Enter a work email."),
  /** The Providers this person may see. A clinic team member can support several. */
  providerIds: z.array(id).min(1, "Pick at least one provider.").max(50),
});
export type ProviderLoginInput = z.infer<typeof ProviderLoginInput>;

export const ProviderLoginView = z.object({
  userId: id,
  name: z.string(),
  email: z.string(),
  providers: z.array(z.object({ id, name: z.string() })),
  /** False until they first sign in. */
  hasSignedIn: z.boolean(),
  invitedAt: z.string().nullable(),
});
export type ProviderLoginView = z.infer<typeof ProviderLoginView>;

export const EmailLinkInput = z.object({ email: z.string().trim().toLowerCase().email("Enter your work email.") });
export type EmailLinkInput = z.infer<typeof EmailLinkInput>;

export const RedeemLinkInput = z.object({ token: z.string().min(20).max(200) });
export type RedeemLinkInput = z.infer<typeof RedeemLinkInput>;

// ---------------------------------------------------------------------------
// My schedule.

export const PROVIDER_SHIFT_STATES = ["covered", "finding", "cancelled"] as const;
export type ProviderShiftState = (typeof PROVIDER_SHIFT_STATES)[number];
export const PROVIDER_SHIFT_STATE_LABELS: Record<ProviderShiftState, string> = {
  covered: "Covered",
  finding: "Finding a scribe",
  cancelled: "Cancelled",
};

export interface ProviderShiftView {
  id: string;
  providerId: string;
  /** Site-local date, YYYY-MM-DD. */
  date: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  siteName: string;
  remote: boolean;
  state: ProviderShiftState;
  scribe: { id: string; name: string } | null;
  /** The regular Scribe who is off this day, when the Shift is covered for their time off. */
  offScribeName: string | null;
}

export const PROVIDER_TIME_OFF_STATES = ["pending", "approved"] as const;
export type ProviderTimeOffState = (typeof PROVIDER_TIME_OFF_STATES)[number];

export interface ProviderTimeOffView {
  id: string;
  scribeId: string;
  scribeName: string;
  startDate: string;
  endDate: string;
  /** Partial day, "HH:MM" Site-local; both null for whole days. */
  startTime: string | null;
  endTime: string | null;
  state: ProviderTimeOffState;
  /** The linked Providers whose regular Scribe this is. */
  providerIds: string[];
}

export interface ProviderSchedule {
  from: string;
  to: string;
  providers: { id: string; name: string }[];
  shifts: ProviderShiftView[];
  timeOff: ProviderTimeOffView[];
}

// ---------------------------------------------------------------------------
// My scribes.

export interface ProviderScribeView {
  id: string;
  name: string;
  /** /api/provider-portal/photos/:id when the Scribe has a photo. */
  photoUrl: string | null;
  workEmail: string;
  /** Null when not on file or the Scribe hid it. */
  phone: string | null;
  /** Which linked Providers they work with, and how many Shifts together in the last 90 days. */
  providers: { id: string; name: string; shifts: number; regular: boolean }[];
  /** Their next Shift with one of the linked Providers, if any in the next 14 days. */
  nextShift: string | null;
}

// ---------------------------------------------------------------------------
// Requests and feedback.

export const PROVIDER_REQUEST_KINDS = ["extra_coverage", "off", "schedule_change", "scribe_change", "training", "other"] as const;
export const ProviderRequestKind = z.enum(PROVIDER_REQUEST_KINDS);
export type ProviderRequestKind = z.infer<typeof ProviderRequestKind>;
export const PROVIDER_REQUEST_KIND_LABELS: Record<ProviderRequestKind, string> = {
  extra_coverage: "Extra coverage",
  off: "I'm off or clinic cancelled",
  schedule_change: "Change my schedule",
  scribe_change: "Change my scribe",
  training: "Training or template help",
  other: "Something else",
};
/** Kinds that are about specific dates. */
export const DATED_REQUEST_KINDS: readonly ProviderRequestKind[] = ["extra_coverage", "off", "schedule_change"];

export const PROVIDER_REQUEST_STATUSES = ["received", "in_progress", "done", "declined"] as const;
export const ProviderRequestStatus = z.enum(PROVIDER_REQUEST_STATUSES);
export type ProviderRequestStatus = z.infer<typeof ProviderRequestStatus>;
export const PROVIDER_REQUEST_STATUS_LABELS: Record<ProviderRequestStatus, string> = {
  received: "Received",
  in_progress: "In progress",
  done: "Done",
  declined: "Can't do",
};

export const ProviderRequestInput = z
  .object({
    providerId: id,
    kind: ProviderRequestKind,
    fromDate: isoDate.nullish(),
    toDate: isoDate.nullish(),
    details: patientSafe(z.string().trim().max(2000)).nullish(),
  })
  .superRefine((v, ctx) => {
    if (DATED_REQUEST_KINDS.includes(v.kind) && !v.fromDate) ctx.addIssue({ code: "custom", path: ["fromDate"], message: "Pick the date." });
    if (v.fromDate && v.toDate && v.toDate < v.fromDate) ctx.addIssue({ code: "custom", path: ["toDate"], message: "The end date is before the start." });
    if (!DATED_REQUEST_KINDS.includes(v.kind) && !v.details) ctx.addIssue({ code: "custom", path: ["details"], message: "Tell us what you need." });
  });
export type ProviderRequestInput = z.infer<typeof ProviderRequestInput>;

export const PROVIDER_FEEDBACK_KINDS = ["concern", "compliment"] as const;
export const ProviderFeedbackKind = z.enum(PROVIDER_FEEDBACK_KINDS);
export type ProviderFeedbackKind = z.infer<typeof ProviderFeedbackKind>;

export const ProviderFeedbackInput = z.object({
  providerId: id,
  kind: ProviderFeedbackKind,
  /** The Scribe it's about; required for a compliment. */
  scribeId: id.nullish(),
  /** The clinic day it's about, if any. */
  date: isoDate.nullish(),
  message: patientSafe(z.string().trim().min(1, "Tell us what happened.").max(2000)),
}).superRefine((v, ctx) => {
  if (v.kind === "compliment" && !v.scribeId) ctx.addIssue({ code: "custom", path: ["scribeId"], message: "Pick the scribe." });
});
export type ProviderFeedbackInput = z.infer<typeof ProviderFeedbackInput>;

export type ProviderItemKind = ProviderRequestKind | ProviderFeedbackKind;

export interface ProviderRequestView {
  id: string;
  providerId: string;
  providerName: string;
  kind: ProviderItemKind;
  fromDate: string | null;
  toDate: string | null;
  details: string | null;
  scribeName: string | null;
  status: ProviderRequestStatus;
  /** What we told them. */
  reply: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string | null;
}

/** Managers answer a request on the Providers page; the sender gets an email. */
export const ProviderRequestUpdate = z.object({
  status: ProviderRequestStatus,
  reply: patientSafe(z.string().trim().max(2000)).nullish(),
});
export type ProviderRequestUpdate = z.infer<typeof ProviderRequestUpdate>;

/** The label for any portal item. */
export function providerItemLabel(kind: ProviderItemKind): string {
  if (kind === "concern") return "Concern";
  if (kind === "compliment") return "Compliment";
  return PROVIDER_REQUEST_KIND_LABELS[kind];
}

/** Whether a scribe on a Provider's Shifts counts as "regular": 3 or more Shifts in the window, or on the weekly pattern. */
export function isRegularScribe(shiftsInWindow: number, onPattern: boolean): boolean {
  return onPattern || shiftsInWindow >= 3;
}
