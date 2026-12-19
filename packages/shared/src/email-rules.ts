/**
 * Email rules (docs/adr/0038): automatic emails a manager builds on the Automatic emails page.
 * A rule is: when <trigger>, only if <conditions>, send <template> to <recipients>, <timing>.
 * The emails Roster used to send on its own are seeded as starter rules anyone can edit.
 */
import { z } from "zod";
import { OPEN_REASONS, OPEN_REASON_LABEL, type OpenReason } from "./shift-tools";
import type { EmailTemplateSystemKey } from "./domain";

export const EMAIL_RULE_TRIGGERS = ["shift_opened", "shift_covered", "scribe_added", "scribe_removed", "scribe_replaced", "days_before"] as const;
export const EmailRuleTrigger = z.enum(EMAIL_RULE_TRIGGERS);
export type EmailRuleTrigger = z.infer<typeof EmailRuleTrigger>;

export const EMAIL_RULE_TRIGGER_LABEL: Record<EmailRuleTrigger, string> = {
  shift_opened: "A shift is left without a scribe",
  shift_covered: "An open shift gets a scribe",
  scribe_added: "A scribe is put on a shift",
  scribe_removed: "A scribe comes off a shift",
  scribe_replaced: "One scribe replaces another on a shift",
  days_before: "A set number of days before a shift",
};
export const EMAIL_RULE_TRIGGER_HINT: Record<EmailRuleTrigger, string> = {
  shift_opened: "Time off or a call-out approved, a scribe taken off, or an open shift published.",
  shift_covered: "Picked up in the portal or assigned by a manager.",
  scribe_added: "Covering an open shift or replacing another scribe.",
  scribe_removed: "Time off or a call-out approved, reassigned, or someone took a shift they posted.",
  scribe_replaced: "A swap, a reassignment, or a pickup of a posted shift.",
  days_before: "Checked every hour. Each shift gets it once.",
};

/** Who a rule emails. "scribe" is whoever is on the shift now; "old_scribe" whoever just came off it. */
export const EMAIL_RULE_RECIPIENTS = ["scribe", "old_scribe", "provider", "provider_team", "clinic_contacts", "chiefs"] as const;
export const EmailRuleRecipient = z.enum(EMAIL_RULE_RECIPIENTS);
export type EmailRuleRecipient = z.infer<typeof EmailRuleRecipient>;
export const EMAIL_RULE_RECIPIENT_LABEL: Record<EmailRuleRecipient, string> = {
  scribe: "The scribe on the shift",
  old_scribe: "The scribe who came off it",
  provider: "The provider",
  provider_team: "The provider's team",
  clinic_contacts: "The site's clinic contacts",
  chiefs: "The provider's Chief Scribes",
};

export const EmailRuleConditions = z.object({
  /** pickup: a scribe asked for it in the portal; not_pickup: anything else (a manager, time off, a swap). */
  changedBy: z.enum(["any", "pickup", "not_pickup"]).default("any"),
  /** Only when the shift's open reason is one of these. Empty = any. */
  openReasons: z.array(z.enum(OPEN_REASONS)).max(5).default([]),
  siteIds: z.array(z.string()).max(200).default([]),
  providerIds: z.array(z.string()).max(500).default([]),
  divisionIds: z.array(z.string()).max(50).default([]),
  /** Only shifts that start within this many days. */
  withinDays: z.number().int().min(1).max(365).nullable().default(null),
  /** Only shifts at least this many days away. */
  beyondDays: z.number().int().min(1).max(365).nullable().default(null),
  /** Whether the provider was already emailed that this shift is open (by a "left without a scribe" rule, or a days-before rule on open shifts). */
  providerEmailedOpen: z.enum(["any", "yes", "no"]).default("any"),
});
export type EmailRuleConditions = z.infer<typeof EmailRuleConditions>;

export const EmailRuleInput = z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
  trigger: EmailRuleTrigger,
  /** days_before only: how many days before the shift. */
  daysBefore: z.number().int().min(0).max(120).nullable().default(null),
  /** days_before only: which shifts. */
  shiftState: z.enum(["any", "open", "filled"]).default("any"),
  conditions: EmailRuleConditions.default(EmailRuleConditions.parse({})),
  templateId: z.string().min(1),
  recipients: z.array(EmailRuleRecipient).max(6).default([]),
  /** Typed addresses, e.g. a regional manager. */
  extraEmails: z.array(z.string().trim().toLowerCase().email()).max(10).default([]),
  /** 0 = right away; otherwise wait this many hours and send only if the shift still matches. */
  delayHours: z.number().int().min(0).max(168).default(0),
});
export type EmailRuleInput = z.infer<typeof EmailRuleInput>;

export const EmailRule = EmailRuleInput.extend({
  id: z.string(),
  position: z.number(),
  /** Which starter rule this began as; null for rules a person made. */
  starterKey: z.string().nullable(),
  updatedAt: z.string(),
});
export type EmailRule = z.infer<typeof EmailRule>;

export const EmailRuleTestInput = z.object({ rule: EmailRuleInput, shiftId: z.string().min(1) });
/** What a rule would do for one shift, if its trigger happened now. Nothing is sent. */
export interface EmailRuleTestResult {
  matches: boolean;
  /** Plain reasons the rule wouldn't send for this shift. */
  blockedBy: string[];
  emails: { to: string; toName: string | null; who: string; subject: string; body: string }[];
}

/** "When a shift is left without a scribe, if it's time off, email the provider, right away." */
export function emailRuleSentence(r: EmailRuleInput, templateName?: string, names?: { sites?: Map<string, string>; providers?: Map<string, string>; divisions?: Map<string, string> }): string {
  const when =
    r.trigger === "days_before"
      ? `${r.daysBefore ?? 0} ${r.daysBefore === 1 ? "day" : "days"} before ${r.shiftState === "open" ? "an open shift" : r.shiftState === "filled" ? "a filled shift" : "a shift"}`
      : EMAIL_RULE_TRIGGER_LABEL[r.trigger].replace(/^A /, "a ").replace(/^An /, "an ").replace(/^One /, "one ");
  const c = r.conditions;
  const ifs: string[] = [];
  if (c.changedBy === "pickup") ifs.push("it was a portal pickup");
  if (c.changedBy === "not_pickup") ifs.push("it wasn't a portal pickup");
  if (c.openReasons.length) ifs.push(`the reason is ${c.openReasons.map((x: OpenReason) => OPEN_REASON_LABEL[x].toLowerCase()).join(" or ")}`);
  const list = (ids: string[], m?: Map<string, string>, what?: string) => (ids.length === 1 && m?.get(ids[0]!) ? m.get(ids[0]!)! : `${ids.length} ${what}`);
  if (c.siteIds.length) ifs.push(`at ${list(c.siteIds, names?.sites, "sites")}`);
  if (c.providerIds.length) ifs.push(`for ${list(c.providerIds, names?.providers, "providers")}`);
  if (c.divisionIds.length) ifs.push(`in ${list(c.divisionIds, names?.divisions, "divisions")}`);
  if (c.withinDays) ifs.push(`it starts within ${c.withinDays} days`);
  if (c.beyondDays) ifs.push(`it's at least ${c.beyondDays} days away`);
  if (c.providerEmailedOpen === "yes") ifs.push("the provider was told it was open");
  if (c.providerEmailedOpen === "no") ifs.push("the provider wasn't told it was open");
  const who = [...r.recipients.map((x) => EMAIL_RULE_RECIPIENT_LABEL[x].replace(/^The /, "the ")), ...r.extraEmails];
  const to = who.length ? who.join(", ") : "nobody yet";
  const timing = r.delayHours ? `${r.delayHours} ${r.delayHours === 1 ? "hour" : "hours"} later, if it still applies` : "right away";
  return `When ${when}${ifs.length ? `, if ${ifs.join(" and ")}` : ""}: send ${templateName ? `“${templateName}”` : "an email"} to ${to}, ${timing}.`;
}

/** The emails Roster sent on its own before rules, as editable starter rules. */
export const STARTER_EMAIL_RULES: { key: string; template: EmailTemplateSystemKey; rule: Omit<EmailRuleInput, "templateId"> }[] = [
  {
    key: "pickup_confirmation",
    template: "pickup_confirmation",
    rule: base({ name: "Pickup confirmation", trigger: "scribe_added", recipients: ["scribe"], conditions: cond({ changedBy: "pickup" }) }),
  },
  {
    key: "posted_shift_taken",
    template: "posted_shift_taken",
    rule: base({ name: "Posted shift taken", trigger: "scribe_replaced", recipients: ["old_scribe"], conditions: cond({ changedBy: "pickup" }) }),
  },
  {
    key: "assigned_confirmation",
    template: "assigned_confirmation",
    rule: base({ name: "Shift assigned", trigger: "scribe_added", recipients: ["scribe"], conditions: cond({ changedBy: "not_pickup", withinDays: 90 }) }),
  },
  {
    key: "scribe_released",
    template: "scribe_released",
    rule: base({ name: "No longer needed on a shift", trigger: "scribe_removed", recipients: ["old_scribe"], conditions: cond({ changedBy: "not_pickup", withinDays: 90 }) }),
  },
  {
    key: "provider_unfilled",
    template: "provider_unfilled",
    rule: base({ name: "Tell the provider a shift is open", trigger: "shift_opened", recipients: ["provider", "provider_team"] }),
  },
  {
    key: "provider_still_open",
    template: "provider_still_open",
    rule: base({
      name: "Still looking",
      enabled: false,
      trigger: "days_before",
      daysBefore: 7,
      shiftState: "open",
      recipients: ["provider", "provider_team"],
      conditions: cond({ providerEmailedOpen: "yes" }),
    }),
  },
  {
    key: "provider_coverage_found",
    template: "provider_coverage_found",
    rule: base({ name: "Coverage found", trigger: "shift_covered", recipients: ["provider", "provider_team"], conditions: cond({ providerEmailedOpen: "yes" }) }),
  },
  {
    key: "provider_notice",
    template: "provider_notice",
    rule: base({ name: "Scribe update to the provider", trigger: "scribe_added", recipients: ["provider", "provider_team"], conditions: cond({ providerEmailedOpen: "no" }) }),
  },
];

function cond(c: Partial<EmailRuleConditions>): EmailRuleConditions {
  return EmailRuleConditions.parse(c);
}
function base(r: Partial<Omit<EmailRuleInput, "templateId">> & Pick<EmailRuleInput, "name" | "trigger">): Omit<EmailRuleInput, "templateId"> {
  return { enabled: true, daysBefore: null, shiftState: "any", conditions: cond({}), recipients: [], extraEmails: [], delayHours: 0, ...r };
}
