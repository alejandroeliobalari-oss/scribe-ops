/**
 * Everything waiting for a manager's yes or no, in one list (MOB1, MOB2, docs/adr/0033). Built
 * from the lists the other pages already load, and decided with the same endpoints, so the
 * Approvals page adds no rules of its own: scope, "already handled" and warnings all come from
 * the API as before.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  covered,
  credentialOutcome,
  type CredentialSubmissionView,
  formatShiftWhen,
  type CallOutView,
  type OpenShiftView,
  type OvertimeApprovalView,
  type ShiftRequestView,
  type ShiftWarning,
  type SwapView,
  type TimeCardCorrectionView,
  type SuggestionView,
  type TimeOffView,
} from "@scribe-ops/shared";
import { API_URL, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { useMe } from "@/lib/auth";
import { useOpenShifts, useShiftRequests } from "@/features/open-shifts/api";
import { useManagerCallOuts, useManagerSwaps } from "@/features/open-shifts/coverage-api";
import { useOvertime } from "@/features/attendance/api";
import { useCan } from "@/lib/auth";
import { describeSuggestion, KIND_LABEL } from "./suggestions";
import { useSnoozedKeys } from "@/features/follow-up/snooze";

export const APPROVAL_KINDS = ["call_out", "pickup", "swap", "time_card", "time_off", "overtime", "credential", "suggestion"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export const APPROVAL_KIND_LABEL: Record<ApprovalKind, string> = {
  call_out: "Call-outs",
  pickup: "Pickups",
  swap: "Swaps",
  time_card: "Time cards",
  time_off: "Time off",
  overtime: "Overtime",
  credential: "Credentials",
  suggestion: "Suggestions",
};

export interface ApprovalItem {
  /** `${kind}:${id}`: unique across kinds. */
  key: string;
  kind: ApprovalKind;
  id: string;
  /** Who is asking. */
  who: string;
  /** What they ask, in a few words. */
  what: string;
  /** Which Shift(s), Site-local. */
  when: string;
  /** Extra context: Provider and Site, hours, reason. */
  detail: string | null;
  /** What approving does, in one line (CVG11): "Approving gives Sam the shift and closes 2 other requests". */
  outcome: string;
  warnings: ShiftWarning[];
  createdAt: string;
  /** Sent after the pay period cutoff, a same-day call-out, and so on. */
  flag: string | null;
  approveLabel: string;
  denyLabel: string;
  approvePath: string;
  denyPath: string;
  /** Pickups for the same Shift: approving one closes the others. */
  group?: string;
  /** Full page for the detail, when one tap isn't enough. */
  link: string;
  /** A document sent with it, opened in a new tab (credentials). */
  fileUrl?: string;
}

const isSenior = (role: string) => role === "senior_chief" || role === "account_manager";

/** Time card corrections still waiting (the Time cards page shares this cache entry). */
const useTimeCards = () =>
  useQuery({ queryKey: liveKey("time_card", "list", "pending"), queryFn: () => get<TimeCardCorrectionView[]>("/api/time-cards?status=pending") });
/** Time off, upcoming (the Time off page shares this cache entry). */
const useTimeOff = () => useQuery({ queryKey: liveKey("time_off", "upcoming"), queryFn: () => get<TimeOffView[]>("/api/time-off") });

function pickupItems(requests: ShiftRequestView[], open: OpenShiftView[]): ApprovalItem[] {
  const byId = new Map(open.map((s) => [s.id, s]));
  const pending = requests.filter((r) => r.status === "pending");
  return pending
    .map((r) => {
      const s = byId.get(r.shiftId);
      const first = r.scribeName.split(" ")[0];
      const rivals = pending.filter((o) => o.shiftId === r.shiftId && o.id !== r.id && !o.part).length;
      const outcome = r.part
        ? `Approving gives ${first} that part; the rest of the shift stays open.`
        : `Approving gives ${first} the shift${s?.postedBy ? ` instead of ${s.postedBy.name}` : ""}${rivals ? ` and declines ${rivals === 1 ? "the other request" : `${rivals} other requests`}` : ""}.`;
      return {
        key: `pickup:${r.id}`,
        kind: "pickup",
        id: r.id,
        who: r.scribeName,
        what: r.part ? "wants part of a shift" : s?.postedBy ? `wants ${s.postedBy.name}'s shift` : "wants to pick up a shift",
        when: s ? formatShiftWhen(r.part ? { ...s, ...r.part } : s) : "Open shift",
        detail: s ? `${s.providerName} · ${s.siteName}` : null,
        outcome,
        warnings: r.warnings,
        createdAt: r.createdAt,
        flag: r.part ? "Part of the shift" : null,
        approveLabel: r.part ? "Approve part" : `Assign ${first}`,
        denyLabel: "Decline",
        approvePath: `/api/open-shifts/requests/${r.id}/approve`,
        denyPath: `/api/open-shifts/requests/${r.id}/deny`,
        group: r.shiftId,
        link: "/coverage#open-shifts",
      } satisfies ApprovalItem;
    });
}

function timeCardItems(rows: TimeCardCorrectionView[]): ApprovalItem[] {
  return rows
    .filter((r) => r.status === "pending")
    .map((r) => ({
      key: `time_card:${r.id}`,
      kind: "time_card",
      id: r.id,
      who: r.scribeName,
      what: "corrected a time card",
      when: `${r.workDate} · ${r.clockIn}–${r.clockOut}${r.breakMinutes ? `, ${r.breakMinutes}\u00a0min break` : ""} (${r.hours}\u00a0h)`,
      detail: `${[r.providerName, r.siteName].filter(Boolean).join(" · ")}${r.providerName || r.siteName ? " · " : ""}scheduled ${r.scheduledStart}–${r.scheduledEnd}`,
      outcome: `Approving changes pay for ${r.workDate} to ${r.hours}\u00a0hours${r.late ? "; enter it in Workday as a historical correction" : ""}.`,
      warnings: [],
      createdAt: r.periodEnd,
      flag: r.late ? "Late: after the cutoff" : null,
      approveLabel: "Approve",
      denyLabel: "Deny",
      approvePath: `/api/time-cards/${r.id}/approve`,
      denyPath: `/api/time-cards/${r.id}/deny`,
      link: "/time-cards",
    }));
}

function swapItems(rows: SwapView[]): ApprovalItem[] {
  return rows
    .filter((s) => s.status === "awaiting_manager")
    .map((s) => ({
      key: `swap:${s.id}`,
      kind: "swap",
      id: s.id,
      who: `${s.from.name} and ${s.to.name}`,
      what: "want to swap shifts",
      when: `${formatShiftWhen(s.from.shift)} ⇄ ${formatShiftWhen(s.to.shift)}`,
      detail: `${s.from.shift.providerName} ⇄ ${s.to.shift.providerName}`,
      outcome: "Approving trades their shifts and updates both schedules.",
      warnings: [...(s.warnings?.from ?? []), ...(s.warnings?.to ?? [])],
      createdAt: s.createdAt,
      flag: null,
      approveLabel: "Approve",
      denyLabel: "Deny",
      approvePath: `/api/coverage/swaps/${s.id}/approve`,
      denyPath: `/api/coverage/swaps/${s.id}/deny`,
      link: "/coverage",
    }));
}

function timeOffItems(rows: TimeOffView[]): ApprovalItem[] {
  // Only Short Notice requests ask a manager anything: Advance ones are approved at once,
  // Call-outs come through the call-out flow, and a Leave of Absence is decided in Workday.
  return rows
    .filter((r) => r.notice === "short" && r.status === "finding_coverage" && !r.okayed)
    .map((r) => {
      const range = r.startDate === r.endDate ? r.startDate : `${r.startDate} to ${r.endDate}`;
      const hours = r.startTime && r.endTime ? ` · ${r.startTime}–${r.endTime}` : "";
      return {
        key: `time_off:${r.id}`,
        kind: "time_off",
        id: r.id,
        who: r.scribeName,
        what: "asked for time off and is finding coverage",
        when: range + hours,
        detail: `${covered(r)} of ${r.shifts.length} shift${r.shifts.length === 1 ? "" : "s"} covered so far`,
        outcome: `OK records that you saw it; ${r.scribeName.split(" ")[0]} keeps finding coverage. Deny keeps the shifts with them.`,
        warnings: [],
        createdAt: r.createdAt,
        flag: null,
        approveLabel: "OK",
        denyLabel: "Deny",
        approvePath: `/api/time-off/${r.id}/approve`,
        denyPath: `/api/time-off/${r.id}/deny`,
        link: "/time-off",
      } satisfies ApprovalItem;
    });
}

function callOutItems(rows: CallOutView[]): ApprovalItem[] {
  return rows
    .filter((r) => r.status === "awaiting_chief")
    .map((r) => ({
      key: `call_out:${r.id}`,
      kind: "call_out",
      id: r.id,
      who: r.scribeName,
      what: "is calling out",
      when: formatShiftWhen(r),
      detail: `${r.providerName} · ${r.siteName}${r.reason ? ` · “${r.reason}”` : ""}`,
      outcome: "Approving opens the shift as urgent and tells the scribes who could cover.",
      warnings: [],
      createdAt: r.createdAt,
      flag: "Urgent",
      approveLabel: "Approve",
      denyLabel: "Deny",
      approvePath: `/api/coverage/call-outs/${r.id}/approve`,
      denyPath: `/api/coverage/call-outs/${r.id}/deny`,
      link: "/coverage",
    }));
}

function overtimeItems(rows: OvertimeApprovalView[]): ApprovalItem[] {
  return rows
    .filter((r) => r.status === "pending")
    .map((r) => ({
      key: `overtime:${r.id}`,
      kind: "overtime",
      id: r.id,
      who: r.scribeName,
      what: "would go over their hours",
      when: r.shiftLabel,
      detail: r.reason,
      outcome: `Approving lets ${r.scribeName.split(" ")[0]} work this shift over their usual hours.`,
      warnings: [],
      createdAt: r.startsAt,
      flag: null,
      approveLabel: "Approve",
      denyLabel: "Deny",
      approvePath: `/api/attendance/overtime/${r.id}/approve`,
      denyPath: `/api/attendance/overtime/${r.id}/deny`,
      link: "/attendance?tab=overtime",
    }));
}

function suggestionItems(rows: SuggestionView[]): ApprovalItem[] {
  return rows
    .filter((r) => r.status === "pending")
    .map((r) => ({
      key: `suggestion:${r.id}`,
      kind: "suggestion",
      id: r.id,
      who: r.scribeName ?? r.providerName ?? "Assistant",
      what: KIND_LABEL[r.kind].toLowerCase(),
      when: r.summary,
      detail: r.shiftLabel,
      outcome: `Approving: ${describeSuggestion(r.payload)}.`.replace(/\.\.$/, "."),
      warnings: [],
      createdAt: r.createdAt,
      flag: r.confidence !== null && r.confidence < 50 ? "Low confidence" : null,
      approveLabel: "Approve",
      denyLabel: "Reject",
      approvePath: `/api/assistant/suggestions/${r.id}/approve`,
      denyPath: `/api/assistant/suggestions/${r.id}/reject`,
      link: "/review",
    }));
}

function credentialItems(rows: CredentialSubmissionView[]): ApprovalItem[] {
  return rows
    .filter((r) => r.status === "pending")
    .map((r) => ({
      key: `credential:${r.id}`,
      kind: "credential",
      id: r.id,
      who: r.scribeName,
      what: `added their ${r.typeName}`,
      when: `Done ${r.completedOn}${r.expiresOn ? ` · expires ${r.expiresOn}` : " · no expiry"}`,
      detail: [
        r.current.completedOn ? `On file now: ${r.current.completedOn}${r.current.expiresOn ? `, expires ${r.current.expiresOn}` : ""}` : "Nothing on file yet",
        r.fileName ? `Document: ${r.fileName}` : "No document",
      ].join(" · "),
      outcome: credentialOutcome(r),
      warnings: [],
      createdAt: r.submittedAt,
      flag: r.current.state === "expired" ? "Expired now" : null,
      approveLabel: "Approve",
      denyLabel: "Decline",
      approvePath: `/api/credentials/submissions/${r.id}/approve`,
      denyPath: `/api/credentials/submissions/${r.id}/deny`,
      link: `/scribes/${r.scribeId}`,
      fileUrl: r.fileName ? `${API_URL}/api/credentials/submissions/${r.id}/file?inline=1` : undefined,
    }));
}

/** Credentials workers added, waiting for this manager (docs/adr/0058). The API keeps only Scribes this manager may edit. */
const useCredentialSubmissions = () =>
  useQuery({ queryKey: liveKey("credential", "submissions", "pending"), queryFn: () => get<CredentialSubmissionView[]>("/api/credentials/submissions?status=pending") });

/** Review Queue suggestions still waiting (the Suggested changes page shares this cache entry). Senior roles only. */
const useSuggestions = (enabled: boolean) =>
  useQuery({
    queryKey: liveKey("suggestion", "list", "pending"),
    queryFn: () => get<SuggestionView[]>("/api/assistant/suggestions?status=pending"),
    enabled,
  });

/** The whole list, urgent kinds first, oldest first inside each kind. */
export function useApprovals() {
  const me = useMe();
  const open = useOpenShifts();
  const requests = useShiftRequests();
  const timeCards = useTimeCards();
  const swaps = useManagerSwaps();
  const timeOff = useTimeOff();
  const callOuts = useManagerCallOuts();
  const senior = isSenior(me.role);
  const overtime = useOvertime(senior && !!me.flags?.overtime_approval);
  const reviewer = useCan("edit_directory");
  const suggestions = useSuggestions(reviewer);
  const credentials = useCredentialSubmissions();
  const parts = [open, requests, timeCards, swaps, timeOff, callOuts, credentials];
  // Snoozed (EVE9, docs/adr/0044): hidden from my list and counts until they come back.
  const snoozed = useSnoozedKeys();
  const all: ApprovalItem[] = [
    ...callOutItems(callOuts.data ?? []),
    ...pickupItems(requests.data ?? [], open.data ?? []),
    ...swapItems(swaps.data ?? []),
    ...timeCardItems(timeCards.data ?? []),
    ...timeOffItems(timeOff.data ?? []),
    ...overtimeItems(overtime.data ?? []),
    ...credentialItems(credentials.data ?? []),
    ...suggestionItems(suggestions.data ?? []),
  ];
  const items = all.filter((i) => !snoozed.has(i.key));
  return {
    items,
    snoozedItems: all.filter((i) => snoozed.has(i.key)).map((item) => ({ item, snooze: snoozed.get(item.key)! })),
    // Show the list as soon as anything loaded; a failed source shows as a note, not a blank page.
    isPending: parts.every((q) => q.isPending),
    failed: [...parts, overtime, suggestions].filter((q) => q.isError).length,
    refetch: () => [...parts, overtime, ...(reviewer ? [suggestions] : [])].forEach((q) => q.refetch()),
  };
}

/** Refetches every list an approval can change. */
export function useInvalidateApprovals() {
  const qc = useQueryClient();
  return () =>
    Promise.all(["shift", "shift_request", "time_card", "time_off", "coverage", "notification", "suggestion", "task", "credential", "scribe"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

/** Approve or deny one item. Throws the ApiError (409 = someone already decided it). */
export function decide(item: ApprovalItem, approve: boolean): Promise<unknown> {
  return post(approve ? item.approvePath : item.denyPath);
}
