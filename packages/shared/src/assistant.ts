/**
 * Owned by workstream: AI assistant: LDA, inbox and Review Queue.
 * Contracts for the Review Queue, Tasks, LDA Requests and assistant settings.
 */
import { z } from "zod";
import { Suggestion, SuggestionPayload, Task, TaskInput } from "./domain";
import { patientSafe } from "./patient-info";

export const AssistantSettingsInput = z.object({
  ldaRequestEveryWeeks: z.number().int().min(1).max(26),
  ldaRequestDaysBefore: z.number().int().min(1).max(60),
  ldaRequestsEnabled: z.boolean(),
  inboxEnabled: z.boolean(),
});
export type AssistantSettingsInput = z.infer<typeof AssistantSettingsInput>;

export const AssistantStatus = AssistantSettingsInput.extend({
  /** False until the Admin connects Gmail (email workstream); the assistant then pauses. */
  googleConnected: z.boolean(),
  lastInboxRunAt: z.string().nullable(),
  lastInboxError: z.string().nullable(),
});
export type AssistantStatus = z.infer<typeof AssistantStatus>;

/** Approve a Suggestion, optionally with an edited payload of the same kind. */
export const ApproveSuggestionInput = z.object({ payload: SuggestionPayload.optional() });
export type ApproveSuggestionInput = z.infer<typeof ApproveSuggestionInput>;

/** A Suggestion as the Review Queue shows it: names resolved so the Admin needn't look them up. */
export const SuggestionView = z.object({
  id: z.string(),
  kind: Suggestion.shape.kind,
  status: z.enum(["pending", "approved", "rejected", "expired"]),
  summary: z.string(),
  rationale: z.string().nullable(),
  payload: SuggestionPayload,
  confidence: z.number().nullable(),
  gmailMessageId: z.string().nullable(),
  scribeName: z.string().nullable(),
  providerName: z.string().nullable(),
  /** e.g. "Tue Jan 5, 13:00 · Central Hospital ED · Dr. Jordan Patel" for shift kinds. */
  shiftLabel: z.string().nullable(),
  decidedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type SuggestionView = z.infer<typeof SuggestionView>;

export const TaskUpdate = TaskInput.partial().extend({
  status: z.enum(["open", "done", "dismissed"]).optional(),
  /** Keep on an AI-made Task: clears the AI tag (docs/adr/0038). */
  aiReview: z.literal(false).optional(),
  /** Required when the person a Task was given to moves its deadline (Ale, 2026-12-18). */
  deadlineReason: patientSafe(z.string().trim().max(500)).optional(),
});
export type TaskUpdate = z.infer<typeof TaskUpdate>;

export const TaskView = Task.extend({
  providerName: z.string().nullable(),
  scribeName: z.string().nullable(),
  /** Who created it (Change Requests show "From <name>"). */
  createdByName: z.string().nullable(),
  assignedToName: z.string().nullable(),
  assignedByName: z.string().nullable(),
  deadlineMovedByName: z.string().nullable(),
  /** The chat an AI-made Task came from, for "Open in chat". */
  chatChannelId: z.string().nullable().optional(),
});

/**
 * A Change Request: a Chief Scribe can't edit Sites, Providers or Scribes, so they ask a
 * senior role to, e.g. "Dr. Patel now works Tue/Thu only". It becomes an open Task with
 * source change_request for whoever has the edit_directory permission.
 */
export const ChangeRequestInput = z.object({
  about: z.enum(["provider", "scribe", "site", "other"]),
  providerId: z.string().min(1).nullable().optional(),
  scribeId: z.string().min(1).nullable().optional(),
  siteId: z.string().min(1).nullable().optional(),
  details: z.string().trim().min(1).max(2000),
});
export type ChangeRequestInput = z.infer<typeof ChangeRequestInput>;
export type TaskView = z.infer<typeof TaskView>;

/** A Scribe due an LDA Request, and why. */
export const LdaRequestDue = z.object({
  scribeId: z.string(),
  name: z.string(),
  personalEmail: z.string().nullable(),
  lastDayAvailable: z.string().nullable(),
  lastSentAt: z.string().nullable(),
  reason: z.enum(["periodic", "before_lda"]),
  /** Prefilled Gmail compose URL, used when Gmail isn't connected. */
  composeUrl: z.string().nullable(),
});
export type LdaRequestDue = z.infer<typeof LdaRequestDue>;
