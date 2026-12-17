/**
 * Automation rules (AI8, docs/adr/0022): simple "when this happens, do that" rules a manager
 * sets up without code. Rules only notify people or add a Task; they never change the
 * schedule or the directory, so nothing goes through the Review Queue.
 */
import { z } from "zod";

export const RULE_TRIGGERS = ["scribe_on_probation", "scribe_deactivated", "scribe_last_day_set", "call_out", "time_off_requested", "open_shift_soon"] as const;
export const RuleTrigger = z.enum(RULE_TRIGGERS);
export type RuleTrigger = z.infer<typeof RuleTrigger>;

export const RULE_TRIGGER_LABELS: Record<RuleTrigger, string> = {
  scribe_on_probation: "A scribe goes On Probation",
  scribe_deactivated: "A scribe is made inactive",
  scribe_last_day_set: "A scribe's Last Day Available is set or changed",
  call_out: "A scribe calls out",
  time_off_requested: "A scribe asks for time off",
  open_shift_soon: "A shift is still open 2 days before it starts",
};

export const RULE_ACTIONS = ["notify_chiefs", "notify_seniors", "notify_user", "create_task"] as const;
export const RuleAction = z.enum(RULE_ACTIONS);
export type RuleAction = z.infer<typeof RuleAction>;

export const RULE_ACTION_LABELS: Record<RuleAction, string> = {
  notify_chiefs: "Notify their Chief Scribe",
  notify_seniors: "Notify Senior Chief Scribes and Account Managers",
  notify_user: "Notify a manager",
  create_task: "Add a Task",
};

export const AutomationRuleInput = z
  .object({
    trigger: RuleTrigger,
    action: RuleAction,
    /** The manager to notify, for notify_user. */
    targetUserId: z.string().min(1).nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((r) => r.action !== "notify_user" || !!r.targetUserId, { message: "Pick who to notify.", path: ["targetUserId"] });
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
    action === "notify_user" ? `notify ${targetName ?? "a manager"}` : RULE_ACTION_LABELS[action].replace(/^N/, "n").replace(/^Add a Task/, "add a Task");
  return `When ${when}, ${what}.`;
}
