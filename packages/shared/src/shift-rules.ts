/**
 * Shift rules (readiness WS5, docs/adr/0064). Each company lists what a person needs before they
 * work a Shift: a current credential, a finished training path, site training, or the Provider's
 * language and gender preference. A rule covers every Shift, one group of the org structure (and
 * everything under it) or one Site, and does one of two things when someone doesn't meet it:
 *
 * - "warn": today's behaviour for provider preferences. People can't pick the Shift up in the
 *   portal; managers can still assign it and see a warning.
 * - "block": nobody can be given the Shift, managers included.
 *
 * Rules are kept in versions like training steps: edit a draft, preview who it affects, publish.
 * An org with no saved rules uses DEFAULT_SHIFT_RULES, which is exactly what Roster did before
 * (provider language and gender, warn), so existing companies see no change.
 *
 * Pure: the API loads the rows (apps/api/src/shift-rules/service.ts).
 */
import { z } from "zod";
import { needsFit, type ScribeTraits, type ShiftNeeds } from "./portal";
import type { ShiftWarning } from "./activity";

export const SHIFT_RULE_KINDS = ["credential", "training", "site_training", "provider_needs"] as const;
export type ShiftRuleKind = (typeof SHIFT_RULE_KINDS)[number];

export const SHIFT_RULE_KIND_LABELS: Record<ShiftRuleKind, { label: string; hint: string }> = {
  credential: { label: "Current credential", hint: "An approved credential that hasn't expired by the day of the shift." },
  training: { label: "Finished training", hint: "Every step of a training path is done." },
  site_training: { label: "Site training", hint: "Trained at the shift's site. Remote shifts don't need it." },
  provider_needs: { label: "Provider's language and gender preference", hint: "Speaks the language the provider or shift asks for, and matches a gender preference." },
};

export const SHIFT_RULE_MODES = ["warn", "block"] as const;
export type ShiftRuleMode = (typeof SHIFT_RULE_MODES)[number];

export const SHIFT_RULE_MODE_LABELS: Record<ShiftRuleMode, { label: string; hint: string }> = {
  warn: { label: "Pickups only", hint: "People can't pick the shift up themselves. Managers can still assign it and see a warning." },
  block: { label: "Hard block", hint: "Nobody can be given the shift, managers included, until they meet the rule." },
};

export const ShiftRuleScope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("node"), nodeId: z.string().min(1) }),
  z.object({ kind: z.literal("site"), siteId: z.string().min(1) }),
]);
export type ShiftRuleScope = z.infer<typeof ShiftRuleScope>;

export const ShiftRule = z
  .object({
    id: z.string().min(1).max(60).regex(/^[a-z0-9_-]+$/),
    kind: z.enum(SHIFT_RULE_KINDS),
    mode: z.enum(SHIFT_RULE_MODES),
    scope: ShiftRuleScope,
    /** credential: which Credential Type (requirement_types.id). */
    requirementTypeId: z.string().min(1).nullable().default(null),
    /** training: which training path must be finished. */
    trainingPathId: z.string().min(1).nullable().default(null),
  })
  .superRefine((r, ctx) => {
    if (r.kind === "credential" && !r.requirementTypeId) ctx.addIssue({ code: "custom", path: ["requirementTypeId"], message: "Pick a credential." });
    if (r.kind === "training" && !r.trainingPathId) ctx.addIssue({ code: "custom", path: ["trainingPathId"], message: "Pick a training path." });
  });
export type ShiftRule = z.infer<typeof ShiftRule>;

export const ShiftRulesInput = z
  .array(ShiftRule)
  .max(50, "Up to 50 rules.")
  .superRefine((rules, ctx) => {
    const ids = new Set<string>();
    for (const [i, r] of rules.entries()) {
      if (ids.has(r.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: "Two rules have the same id." });
      ids.add(r.id);
    }
    const keys = new Set<string>();
    for (const [i, r] of rules.entries()) {
      const k = ruleKey(r);
      if (keys.has(k)) ctx.addIssue({ code: "custom", path: [i], message: "That rule is already on the list for the same shifts." });
      keys.add(k);
    }
  });
export const SaveShiftRulesInput = z.object({ rules: ShiftRulesInput });

/** Two rules that check the same thing for the same Shifts (the mode aside) are duplicates. */
export function ruleKey(r: ShiftRule): string {
  const scope = r.scope.kind === "all" ? "all" : r.scope.kind === "node" ? `node:${r.scope.nodeId}` : `site:${r.scope.siteId}`;
  return `${r.kind}|${r.requirementTypeId ?? ""}|${r.trainingPathId ?? ""}|${scope}`;
}

/** What Roster did before shift rules: provider language and gender block pickups and warn managers. */
export const DEFAULT_SHIFT_RULES: ShiftRule[] = [{ id: "provider_needs", kind: "provider_needs", mode: "warn", scope: { kind: "all" }, requirementTypeId: null, trainingPathId: null }];

/** A new rule's id, unique among the others. */
export function ruleIdFor(kind: ShiftRuleKind, taken: Iterable<string>): string {
  const have = new Set(taken);
  for (let n = 1; ; n++) {
    const id = `${kind.replace(/_/g, "-")}-${n}`;
    if (!have.has(id)) return id;
  }
}

// ---------------------------------------------------------------------------
// Checking a person against the rules

/** What Roster knows about one person, for the rules that are on. */
export interface RuleFacts extends ScribeTraits {
  /** Approved credentials by Credential Type: when each expires (null = never). Only entries with a date on file. */
  credentials?: ReadonlyMap<string, string | null>;
  trainedSiteIds?: ReadonlySet<string>;
  finishedPathIds?: ReadonlySet<string>;
}

/** The Shift being checked. */
export interface RuleShift {
  siteId: string;
  /** The Site's group and every group above it in the org structure. */
  nodeIds: readonly string[];
  /** The Shift's local date, for credential expiry. */
  date: string;
  needs?: ShiftNeeds;
  remote?: boolean;
}

/** Names for messages. */
export interface RuleNames {
  credential?(id: string): string | undefined;
  path?(id: string): string | undefined;
  site?(id: string): string | undefined;
  node?(id: string): string | undefined;
}

export interface RuleMiss {
  ruleId: string;
  kind: ShiftRuleKind;
  mode: ShiftRuleMode;
  message: string;
}

export function ruleApplies(r: ShiftRule, s: Pick<RuleShift, "siteId" | "nodeIds" | "remote">): boolean {
  if (r.kind === "site_training" && s.remote) return false;
  if (r.scope.kind === "all") return true;
  if (r.scope.kind === "site") return r.scope.siteId === s.siteId;
  return s.nodeIds.includes(r.scope.nodeId);
}

/** Every rule this person doesn't meet for this Shift, in list order. */
export function ruleMisses(rules: readonly ShiftRule[], f: RuleFacts, s: RuleShift, names: RuleNames = {}): RuleMiss[] {
  const out: RuleMiss[] = [];
  for (const r of rules) {
    if (!ruleApplies(r, s)) continue;
    const add = (message: string) => out.push({ ruleId: r.id, kind: r.kind, mode: r.mode, message });
    switch (r.kind) {
      case "provider_needs":
        if (s.needs) for (const m of needsFit(f, s.needs).misses) add(m);
        break;
      case "credential": {
        const name = names.credential?.(r.requirementTypeId!) ?? "a required credential";
        const has = f.credentials?.has(r.requirementTypeId!);
        const expires = f.credentials?.get(r.requirementTypeId!) ?? null;
        if (!has) add(`No approved ${name} on file`);
        else if (expires && expires < s.date) add(`${name} expires ${expires}, before this shift`);
        break;
      }
      case "training":
        if (!f.finishedPathIds?.has(r.trainingPathId!)) add(`Hasn't finished ${names.path?.(r.trainingPathId!) ?? "the required training"}`);
        break;
      case "site_training":
        if (!f.trainedSiteIds?.has(s.siteId)) add(`No site training for ${names.site?.(s.siteId) ?? "this site"}`);
        break;
    }
  }
  return out;
}

/**
 * Misses as Shift Warnings. A warn-mode provider preference keeps its old "needs" kind (and
 * text), so nothing changes for orgs on the default rules; other warn rules are "rule_warn";
 * hard blocks are "rule_block".
 */
export function ruleWarnings(misses: readonly RuleMiss[]): ShiftWarning[] {
  return misses.map((m) => ({
    kind: m.mode === "block" ? ("rule_block" as const) : m.kind === "provider_needs" ? ("needs" as const) : ("rule_warn" as const),
    message: m.message,
  }));
}

/** Warning kinds that keep a person from picking a Shift up in the portal (or by text). */
export const PICKUP_RULE_WARNINGS = ["needs", "rule_warn", "rule_block"] as const;

/** "Current BLS, shifts in North region". */
export function describeRule(r: ShiftRule, names: RuleNames = {}): string {
  const what =
    r.kind === "credential"
      ? `Current ${names.credential?.(r.requirementTypeId!) ?? "credential"}`
      : r.kind === "training"
        ? `Finished ${names.path?.(r.trainingPathId!) ?? "training path"}`
        : SHIFT_RULE_KIND_LABELS[r.kind].label;
  return `${what}, ${describeScope(r.scope, names)}`;
}

export function describeScope(s: ShiftRuleScope, names: RuleNames = {}): string {
  if (s.kind === "all") return "every shift";
  if (s.kind === "site") return `shifts at ${names.site?.(s.siteId) ?? "a removed site"}`;
  return `shifts in ${names.node?.(s.nodeId) ?? "a removed group"}`;
}

// ---------------------------------------------------------------------------
// Versions, preview

export interface ShiftRulesVersionView {
  id: string;
  number: number;
  status: "draft" | "published" | "retired";
  rules: ShiftRule[];
  publishedAt: string | null;
  publishedByName: string | null;
  updatedAt: string | null;
}

export interface ShiftRulesView {
  /** What applies now. Version 0 = Roster's defaults, never edited. */
  published: ShiftRulesVersionView;
  draft: ShiftRulesVersionView | null;
  history: { id: string; number: number; publishedAt: string | null; publishedByName: string | null }[];
  /** Choices for the rule editor. */
  options: {
    credentials: { id: string; name: string }[];
    paths: { id: string; name: string }[];
    sites: { id: string; name: string }[];
    nodes: { id: string; name: string; levelName: string; depth: number }[];
  };
}

export interface RuleChange {
  ruleId: string;
  change: "added" | "removed" | "changed";
  label: string;
  /** For changed rules: "Warn → Hard block", "Every shift → Shifts at North clinic". */
  detail: string | null;
}

export function diffRules(before: readonly ShiftRule[], after: readonly ShiftRule[], names: RuleNames = {}): RuleChange[] {
  const out: RuleChange[] = [];
  const old = new Map(before.map((r) => [r.id, r]));
  const next = new Map(after.map((r) => [r.id, r]));
  for (const r of after) {
    const o = old.get(r.id);
    if (!o) out.push({ ruleId: r.id, change: "added", label: describeRule(r, names), detail: SHIFT_RULE_MODE_LABELS[r.mode].label });
    else if (ruleKey(o) !== ruleKey(r) || o.mode !== r.mode) {
      const parts: string[] = [];
      if (o.mode !== r.mode) parts.push(`${SHIFT_RULE_MODE_LABELS[o.mode].label} → ${SHIFT_RULE_MODE_LABELS[r.mode].label}`);
      if (ruleKey({ ...o, mode: r.mode }) !== ruleKey(r)) parts.push(`was: ${describeRule(o, names)}`);
      out.push({ ruleId: r.id, change: "changed", label: describeRule(r, names), detail: parts.join("; ") || null });
    }
  }
  for (const r of before) if (!next.has(r.id)) out.push({ ruleId: r.id, change: "removed", label: describeRule(r, names), detail: null });
  return out;
}

export interface ShiftRulesPreview {
  nextNumber: number;
  changes: RuleChange[];
  /** How far ahead the preview looks. */
  days: number;
  /** Shifts already given to someone a new or stricter hard block would stop. Roster doesn't take them away. */
  assignedBlocked: { shiftId: string; when: string; providerName: string; scribeName: string; reason: string }[];
  assignedBlockedCount: number;
  /** Assigned shifts that would newly show a warning. */
  assignedWarnedCount: number;
  /** Open shifts in the window, and people who could pick at least one up before but would be kept off one now. */
  openShifts: number;
  peopleKeptOff: { count: number; names: string[] };
  /** People who could pick up again (a rule removed or eased). */
  peopleLetIn: { count: number; names: string[] };
  /** Per rule in the draft: active people who don't meet it today. Null for rules that depend on the shift (site training, provider preference). */
  perRule: { ruleId: string; label: string; mode: ShiftRuleMode; missing: number | null; names: string[] }[];
  activePeople: number;
}
