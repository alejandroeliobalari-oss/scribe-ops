/**
 * Automation rules (AI8, docs/adr/0022): simple "when this happens, do that" rules a manager
 * sets up without code. Rules only notify people or add a Task; they never change the
 * schedule or the directory, so nothing goes through the Review Queue.
 */
import { z } from "zod";

export const RULE_TRIGGERS = [
  "scribe_on_probation",
  "scribe_deactivated",
  "scribe_last_day_set",
  "call_out",
  "time_off_requested",
  "open_shift_soon",
  // Round two, workstream 7 (AI3, docs/adr/0031)
  "missed_clock_in",
  "late_correction",
  "requirement_expiring",
  "swap_proposed",
] as const;
export const RuleTrigger = z.enum(RULE_TRIGGERS);
export type RuleTrigger = z.infer<typeof RuleTrigger>;

export const RULE_TRIGGER_LABELS: Record<RuleTrigger, string> = {
  scribe_on_probation: "A scribe goes on probation",
  scribe_deactivated: "A scribe is made inactive",
  scribe_last_day_set: "A scribe's last day available is set or changed",
  call_out: "A scribe calls out",
  time_off_requested: "A scribe asks for time off",
  open_shift_soon: "A shift is still open 2 days before it starts",
  missed_clock_in: "A scribe hasn't clocked in to a shift that started",
  late_correction: "A time card correction comes in after the cutoff",
  requirement_expiring: "A badge, training or screening expires within 30 days",
  swap_proposed: "Two scribes propose a shift swap",
};

export const RULE_ACTIONS = ["notify_chiefs", "notify_seniors", "notify_user", "create_task"] as const;
export const RuleAction = z.enum(RULE_ACTIONS);
export type RuleAction = z.infer<typeof RuleAction>;

export const RULE_ACTION_LABELS: Record<RuleAction, string> = {
  notify_chiefs: "Notify their Chief Scribe",
  notify_seniors: "Notify Senior Chief Scribes and Account Managers",
  notify_user: "Notify a manager",
  create_task: "Add a task",
};

export const AutomationRuleInput = z
  .object({
    trigger: RuleTrigger,
    action: RuleAction,
    /** The manager to notify, for notify_user. */
    targetUserId: z.string().min(1).nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((r) => r.action !== "notify_user" || !!r.targetUserId, { message: "Choose who to notify.", path: ["targetUserId"] });
export type AutomationRuleInput = z.infer<typeof AutomationRuleInput>;

export interface AutomationRuleView {
  id: string;
  trigger: RuleTrigger;
  action: RuleAction;
  targetUserId: string | null;
  targetName: string | null;
  enabled: boolean;
  /** "When a scribe goes On Probation, notify their Chief Scribe." */
  sentence: string;
  /** How many times it has run. */
  runs: number;
  lastRunAt: string | null;
  createdAt: string;
}

export function ruleSentence(trigger: RuleTrigger, action: RuleAction, targetName?: string | null): string {
  const when = RULE_TRIGGER_LABELS[trigger].replace(/^A /, "a ");
  const what =
    action === "notify_user" ? `notify ${targetName ?? "a manager"}` : RULE_ACTION_LABELS[action].replace(/^N/, "n").replace(/^Add a task/, "add a task");
  return `When ${when}, ${what}.`;
}

/**
 * Rule templates (AI7, docs/adr/0031): ready-made rules a manager adds in one tap. Each is an
 * ordinary rule (trigger + action) once added, so it can be switched off or removed like any other.
 */
export interface RuleTemplate {
  id: string;
  title: string;
  why: string;
  trigger: RuleTrigger;
  action: Exclude<RuleAction, "notify_user">;
}

export const RULE_TEMPLATES: RuleTemplate[] = [
  { id: "call_out_chief", title: "Tell the chief about every call-out", why: "The chief hears at once, even when the scribe only told the clinic.", trigger: "call_out", action: "notify_chiefs" },
  { id: "missed_clock_in_chief", title: "Chase missed clock-ins", why: "The chief can call the scribe before the provider notices.", trigger: "missed_clock_in", action: "notify_chiefs" },
  { id: "open_soon_task", title: "Task for shifts still open 2 days out", why: "Nobody forgets a gap that is close.", trigger: "open_shift_soon", action: "create_task" },
  { id: "late_correction_seniors", title: "Flag late time card corrections", why: "Late ones need a historical correction in Workday.", trigger: "late_correction", action: "notify_seniors" },
  { id: "requirement_task", title: "Task for expiring requirements", why: "Badges and screenings are renewed before they lapse.", trigger: "requirement_expiring", action: "create_task" },
  { id: "swap_chief", title: "Tell the chief about proposed swaps", why: "The chief sees swaps coming before they need approval.", trigger: "swap_proposed", action: "notify_chiefs" },
  { id: "lda_seniors", title: "Tell senior managers about departures", why: "Replacements and the exit steps start the same day.", trigger: "scribe_last_day_set", action: "notify_seniors" },
  { id: "probation_task", title: "Task when a scribe goes on probation", why: "Every probation gets a follow-up plan.", trigger: "scribe_on_probation", action: "create_task" },
];
