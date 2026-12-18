/**
 * Review Queue suggestions in words: their kind, and what approving one will do (CVG11). Shared by
 * the Review page and the Approvals inbox (round 2 FLO1).
 */
import type { SuggestionPayload, SuggestionView } from "@scribe-ops/shared";
import { formatDate } from "@/components/assistant/api";

export const KIND_LABEL: Record<SuggestionView["kind"], string> = {
  lda_update: "Last day available (LDA) update",
  create_task: "New task",
  drop_request: "Drop request",
  shift_request: "Shift request",
  provider_contact_update: "Provider contact",
  preference_note: "Preference note",
  new_scribe: "New scribe",
  reassign_shifts: "Shift change",
  schedule_change: "Regular schedule",
};

/** What approving will do, in plain words. */
export function describeSuggestion(p: SuggestionPayload): string {
  switch (p.kind) {
    case "lda_update":
      return p.lastDayAvailable ? `Set last day available to ${formatDate(p.lastDayAvailable)}` : "Clear the last day available (not leaving)";
    case "create_task":
      return `Add task: ${p.task.title}${p.task.dueDate ? ` (due ${formatDate(p.task.dueDate)})` : ""}`;
    case "drop_request":
      return `Create a ${p.isCallOut ? "same-day call-out " : ""}drop request${p.reason ? `: ${p.reason}` : ""}`;
    case "shift_request":
      return "Create a shift request for this open shift";
    case "provider_contact_update":
      return `Update contact: ${[p.email, p.phone].filter(Boolean).join(", ")}`;
    case "preference_note":
      return `Add a task to file this preference: ${p.note}`;
    case "new_scribe":
      return `Add scribe ${p.scribe.name} (${p.scribe.workEmail})`;
    case "reassign_shifts": {
      const n = p.shiftIds.length;
      const what = `${n} shift${n === 1 ? "" : "s"}`;
      const list = p.shiftLabels.length ? `: ${p.shiftLabels.join("; ")}` : "";
      return p.toScribeId ? `Give ${what} to ${p.toScribeName ?? "another scribe"}${list}` : `Open ${what} for pickup${list}`;
    }
    case "schedule_change":
      return p.replacesPatternId
        ? `Replace the current regular schedule with ${p.label}. The regular scribe stays the same.`
        : `Add a regular schedule: ${p.label}. New shifts start open.`;
  }
}

