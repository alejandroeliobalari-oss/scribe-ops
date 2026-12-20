/**
 * Settings > Shift rules (readiness WS5, docs/adr/0064). What a person needs before they work a
 * shift: a current credential, finished training, site training, or the provider's language and
 * gender preference. Each rule covers every shift, one group of the org structure or one site, and
 * either keeps people from picking the shift up (managers can still assign with a warning) or is a
 * hard block for everyone. Edit a draft, see who it affects over the next two weeks, then publish.
 *
 * References (2026-12-20): Stripe Radar rules groups rules by what they do (block, review, allow),
 * each group with its own Add; incident.io lists rules as rows with "Add another rule". So rules
 * sit in two groups, Hard blocks and Pickups only, as ruled rows.
 * React Bits Pro checked: forms-8 "Rule builder with a live test" is a field/operator/value
 * condition builder over sample rows, more than a fixed list of rule kinds needs; its row and
 * panel styles are the kit's already (rowsRuled, itemRow), and its "live test" idea is the
 * Before you publish panel here, fed by the server's preview.
 */
import * as React from "react";
import { Pencil, Plus, ShieldAlert, ShieldX, Trash2 } from "lucide-react";
import {
  SHIFT_RULE_KINDS,
  SHIFT_RULE_KIND_LABELS,
  SHIFT_RULE_MODES,
  SHIFT_RULE_MODE_LABELS,
  ShiftRule as ShiftRuleSchema,
  describeRule,
  ruleIdFor,
  type RuleChange,
  type RuleNames,
  type ShiftRule,
  type ShiftRuleMode,
  type ShiftRulesView,
} from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { SaveStatus } from "@/components/ui/save-status";
import { Skeleton } from "@/components/ui/skeleton";
import { itemContent, itemDescription, itemRow, itemTitle, rowsRuled } from "@/components/ui/pro";
import { ApiError } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { formatDate } from "@/features/directory/shared";
import { useDiscardRulesDraft, usePublishRules, useRulesPreview, useSaveRulesDraft, useShiftRules } from "./api";

const errorText = (e: unknown) => {
  if (e instanceof ApiError) {
    const b = e.body as { message?: string } | null;
    if (b?.message) return b.message;
  }
  return "Something went wrong. Try again.";
};

function namesOf(v: ShiftRulesView): RuleNames {
  const m = (rows: { id: string; name: string }[]) => {
    const map = new Map(rows.map((r) => [r.id, r.name]));
    return (id: string) => map.get(id);
  };
  return { credential: m(v.options.credentials), path: m(v.options.paths), site: m(v.options.sites), node: m(v.options.nodes) };
}

const GROUPS: { mode: ShiftRuleMode; title: string; empty: string; icon: typeof ShieldX }[] = [
  { mode: "block", title: "Hard blocks", empty: "No hard blocks. Managers can always assign, with a warning.", icon: ShieldX },
  { mode: "warn", title: "Pickups only", empty: "None. People can pick up any shift that has no hard block.", icon: ShieldAlert },
];

export function ShiftRulesSettings() {
  const q = useShiftRules();
  const canEdit = useCan("settings");
  const save = useSaveRulesDraft();
  const discard = useDiscardRulesDraft();
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = React.useState<{ rule: ShiftRule | null; mode: ShiftRuleMode } | null>(null);
  if (q.isPending) return <Skeleton className="h-64" />;
  if (!q.data) return null;
  const view = q.data;
  const names = namesOf(view);
  const draft = view.draft;
  const rules = (draft ?? view.published).rules;
  const write = (next: ShiftRule[]) => save.mutate(next, { onError: (e) => toast(errorText(e)) });

  return (
    <>
      <Card data-testid="shift-rules-editor">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-stack">
            Shift rules
            {draft ? (
              <Badge variant="attention">Draft, version {draft.number}</Badge>
            ) : (
              <Badge variant="secondary">{view.published.number === 0 ? "Roster's defaults" : `Version ${view.published.number}, published`}</Badge>
            )}
          </CardTitle>
          <CardDescription>
            What someone needs before they work a shift. A hard block stops everyone, managers too. Pickups only keeps people from taking the shift themselves; managers can still assign it and see a warning.
            {!draft && view.published.publishedAt && ` Published ${formatDate(view.published.publishedAt.slice(0, 10))}${view.published.publishedByName ? ` by ${view.published.publishedByName}` : ""}.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {GROUPS.map((g) => {
            const list = rules.filter((r) => r.mode === g.mode);
            return (
              <section key={g.mode} aria-labelledby={`rules-${g.mode}`} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-inner">
                  <h3 id={`rules-${g.mode}`} className="flex items-center gap-inner text-sm font-semibold">
                    <g.icon className={cn("size-4", g.mode === "block" ? "text-destructive" : "text-warning-foreground")} aria-hidden />
                    {g.title}
                  </h3>
                  {canEdit && draft && (
                    <Button size="sm" variant="outline" onClick={() => setEditing({ rule: null, mode: g.mode })}>
                      <Plus /> Add rule
                    </Button>
                  )}
                </div>
                {list.length ? (
                  <ul className={cn(rowsRuled, "rounded-control border")} aria-label={g.title}>
                    {list.map((r) => (
                      <li key={r.id} className={cn(itemRow, "items-start px-3")}>
                        <div className={itemContent}>
                          <p className={itemTitle}>{describeRule(r, names)}</p>
                          <p className={itemDescription}>{SHIFT_RULE_KIND_LABELS[r.kind].hint}</p>
                        </div>
                        {canEdit && draft && (
                          <div className="flex items-center gap-1">
                            <Button size="icon-sm" variant="ghost" aria-label={`Edit ${describeRule(r, names)}`} onClick={() => setEditing({ rule: r, mode: r.mode })}>
                              <Pencil />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Remove ${describeRule(r, names)}`}
                              disabled={save.isPending}
                              onClick={async () => {
                                if (await confirm({ title: "Remove this rule?", description: "It leaves the draft. The published rules still apply until you publish.", confirmLabel: "Remove rule", destructive: true }))
                                  write(rules.filter((x) => x.id !== r.id));
                              }}
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground rounded-control border border-dashed px-3 py-2 text-sm">{g.empty}</p>
                )}
              </section>
            );
          })}

          {canEdit && (
            <div className="flex flex-wrap items-center gap-inner">
              {draft ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={discard.isPending}
                    onClick={async () => {
                      if (await confirm({ title: "Throw the draft away?", description: "The published rules stay as they are.", confirmLabel: "Discard draft", destructive: true }))
                        discard.mutate(undefined, { onError: (e) => toast(errorText(e)) });
                    }}
                  >
                    Discard draft
                  </Button>
                  <SaveStatus status={save.status} />
                </>
              ) : (
                <Button size="sm" variant="outline" loading={save.isPending} onClick={() => write(rules)}>
                  <Pencil /> Edit rules
                </Button>
              )}
            </div>
          )}

          {draft && <PublishPanel view={view} />}
        </CardContent>
      </Card>
      {editing && (
        <RuleDialog
          view={view}
          rule={editing.rule}
          mode={editing.mode}
          taken={rules.filter((r) => r.id !== editing.rule?.id).map((r) => r.id)}
          onClose={() => setEditing(null)}
          onSave={(r) => {
            const next = editing.rule ? rules.map((x) => (x.id === editing.rule!.id ? r : x)) : [...rules, r];
            save.mutate(next, { onSuccess: () => setEditing(null), onError: (e) => toast(errorText(e)) });
          }}
        />
      )}
    </>
  );
}

// ---- Publish -------------------------------------------------------------------------------------

const CHANGE_WORDS: Record<RuleChange["change"], string> = { added: "Added", removed: "Removed", changed: "Changed" };
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
const andMore = (names: string[], count: number) => `${names.join(", ")}${count > names.length ? `, and ${count - names.length} more` : ""}`;

function PublishPanel({ view }: { view: ShiftRulesView }) {
  const preview = useRulesPreview(view.draft?.updatedAt);
  const publish = usePublishRules();
  const toast = useToast();
  const confirm = useConfirm();
  const p = preview.data;
  return (
    <section aria-labelledby="rules-preview" className="space-y-3 rounded-control border p-3" data-testid="shift-rules-preview">
      <h3 id="rules-preview" className="text-sm font-semibold">
        Before you publish
      </h3>
      {!p ? (
        <Skeleton className="h-20" />
      ) : (
        <>
          {p.changes.length ? (
            <ul className="space-y-1 text-sm">
              {p.changes.map((c) => (
                <li key={`${c.change}-${c.ruleId}`}>
                  <span className="font-medium">{CHANGE_WORDS[c.change]}:</span> {c.label}
                  {c.detail && <span className="text-muted-foreground"> ({c.detail})</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">No changes from the published rules yet.</p>
          )}
          {p.changes.length > 0 && (
            <dl className="grid gap-2 text-sm sm:grid-cols-3">
              <div className="rounded-control bg-muted/50 p-2">
                <dt className="text-muted-foreground">Already given, now blocked</dt>
                <dd className={cn("text-lg font-semibold tabular-nums", p.assignedBlockedCount > 0 && "text-destructive")}>{p.assignedBlockedCount}</dd>
              </div>
              <div className="rounded-control bg-muted/50 p-2">
                <dt className="text-muted-foreground">Kept off open shifts</dt>
                <dd className="text-lg font-semibold tabular-nums">{p.peopleKeptOff.count}</dd>
              </div>
              <div className="rounded-control bg-muted/50 p-2">
                <dt className="text-muted-foreground">New warnings on given shifts</dt>
                <dd className="text-lg font-semibold tabular-nums">{p.assignedWarnedCount}</dd>
              </div>
            </dl>
          )}
          {p.assignedBlockedCount > 0 && (
            <Alert variant="destructive">
              <AlertDescription>
                <p>
                  In the next {p.days} days, {p.assignedBlockedCount === 1 ? "1 shift is" : `${p.assignedBlockedCount} shifts are`} already given to someone these rules would block. Roster leaves them where they are; reassign them
                  yourself.
                </p>
                <ul className="mt-1 list-disc ps-5">
                  {p.assignedBlocked.slice(0, 8).map((s) => (
                    <li key={s.shiftId}>
                      {s.scribeName}, {s.providerName} on {s.when}: {s.reason}
                    </li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}
          {p.changes.length > 0 && (
            <ul className="text-muted-foreground space-y-1 text-sm">
              <li>
                {p.peopleKeptOff.count
                  ? `${people(p.peopleKeptOff.count)} could no longer pick up ${p.openShifts === 1 ? "the 1 open shift" : `at least one of the ${p.openShifts} open shifts`} in the next ${p.days} days: ${andMore(p.peopleKeptOff.names, p.peopleKeptOff.count)}.`
                  : `Nobody loses an open shift they could pick up now (${p.openShifts} open in the next ${p.days} days).`}
              </li>
              {p.peopleLetIn.count > 0 && <li>{`${people(p.peopleLetIn.count)} could pick up shifts they can't now: ${andMore(p.peopleLetIn.names, p.peopleLetIn.count)}.`}</li>}
              {p.perRule
                .filter((r) => r.missing)
                .map((r) => (
                  <li key={r.ruleId}>
                    {r.label}: {people(r.missing!)} of {p.activePeople} don't meet it today ({andMore(r.names, r.missing!)}).
                  </li>
                ))}
            </ul>
          )}
          <Button
            size="sm"
            loading={publish.isPending}
            disabled={!p.changes.length}
            onClick={async () => {
              if (
                !(await confirm({
                  title: `Publish version ${p.nextNumber} of the shift rules?`,
                  description: "Pickups, assigning, Smart Assign and Coverage use them from now on. Shifts already given stay where they are.",
                  confirmLabel: "Publish",
                }))
              )
                return;
              publish.mutate(undefined, { onSuccess: (v) => toast(`Version ${v.number} published.`), onError: (e) => toast(errorText(e)) });
            }}
          >
            Publish version {p.nextNumber}
          </Button>
        </>
      )}
    </section>
  );
}

// ---- One rule ------------------------------------------------------------------------------------

function RuleDialog({ view, rule, mode: startMode, taken, onClose, onSave }: { view: ShiftRulesView; rule: ShiftRule | null; mode: ShiftRuleMode; taken: string[]; onClose: () => void; onSave: (r: ShiftRule) => void }) {
  const { credentials, paths, sites, nodes } = view.options;
  const [kind, setKind] = React.useState<ShiftRule["kind"]>(rule?.kind ?? "credential");
  const [mode, setMode] = React.useState<ShiftRuleMode>(rule?.mode ?? startMode);
  const [credential, setCredential] = React.useState(rule?.requirementTypeId ?? credentials[0]?.id ?? "");
  const [path, setPath] = React.useState(rule?.trainingPathId ?? paths[0]?.id ?? "");
  const scope0 = rule?.scope ?? { kind: "all" as const };
  const [scopeKind, setScopeKind] = React.useState<ShiftRule["scope"]["kind"]>(scope0.kind);
  const [nodeId, setNodeId] = React.useState(scope0.kind === "node" ? scope0.nodeId : (nodes[0]?.id ?? ""));
  const [siteId, setSiteId] = React.useState(scope0.kind === "site" ? scope0.siteId : (sites[0]?.id ?? ""));
  const [error, setError] = React.useState<string | null>(null);

  const submit = () => {
    const scope = scopeKind === "all" ? { kind: "all" as const } : scopeKind === "node" ? { kind: "node" as const, nodeId } : { kind: "site" as const, siteId };
    const parsed = ShiftRuleSchema.safeParse({
      id: rule?.id ?? ruleIdFor(kind, taken),
      kind,
      mode,
      scope,
      requirementTypeId: kind === "credential" ? credential || null : null,
      trainingPathId: kind === "training" ? path || null : null,
    });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check the rule.");
    if ((scope.kind === "node" && !nodeId) || (scope.kind === "site" && !siteId)) return setError("Pick where it applies.");
    onSave(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="rule-dialog-title" className="sm:max-w-lg">
      <form
        className="contents"
        data-no-dirty
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <DialogHeader>
          <DialogTitle id="rule-dialog-title">{rule ? "Edit rule" : "Add rule"}</DialogTitle>
          <DialogDescription>Saved to the draft. Nothing changes until you publish.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-stack">
          <Field label="They need" hint={SHIFT_RULE_KIND_LABELS[kind].hint}>
            <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as ShiftRule["kind"])}>
              {SHIFT_RULE_KINDS.map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {SHIFT_RULE_KIND_LABELS[k].label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {kind === "credential" && (
            <Field label="Credential" hint="From Settings > Attendance, Credentials. Only approved, unexpired ones count.">
              <NativeSelect value={credential} onChange={(e) => setCredential(e.target.value)}>
                {credentials.length === 0 && <NativeSelectOption value="">Add a credential first</NativeSelectOption>}
                {credentials.map((c) => (
                  <NativeSelectOption key={c.id} value={c.id}>
                    {c.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          {kind === "training" && (
            <Field label="Training path" hint="From Settings > Training steps. People onboarded before Roster tracked training count as done with the default path.">
              <NativeSelect value={path} onChange={(e) => setPath(e.target.value)}>
                {paths.map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="For">
            <NativeSelect value={scopeKind} onChange={(e) => setScopeKind(e.target.value as ShiftRule["scope"]["kind"])}>
              <NativeSelectOption value="all">Every shift</NativeSelectOption>
              {nodes.length > 0 && <NativeSelectOption value="node">Shifts in one group (and everything under it)</NativeSelectOption>}
              <NativeSelectOption value="site">Shifts at one site</NativeSelectOption>
            </NativeSelect>
          </Field>
          {scopeKind === "node" && (
            <Field label="Group" hint="From Settings > Structure.">
              <NativeSelect value={nodeId} onChange={(e) => setNodeId(e.target.value)}>
                {nodes.map((n) => (
                  <NativeSelectOption key={n.id} value={n.id}>
                    {`${"\u2003".repeat(n.depth)}${n.name} (${n.levelName})`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          {scopeKind === "site" && (
            <Field label="Site">
              <NativeSelect value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                {sites.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          <fieldset className="grid gap-inner">
            <legend className="mb-1 text-sm font-medium">When someone doesn't meet it</legend>
            {[...SHIFT_RULE_MODES].reverse().map((m) => (
              <label key={m} className={cn("flex cursor-pointer items-start gap-stack rounded-md border p-3 text-sm", mode === m ? "border-brand bg-brand/6" : "hover:bg-muted/50")}>
                <input type="radio" name="rule-mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="accent-brand mt-0.5 size-4" />
                <span className="grid gap-0.5">
                  <span className="font-medium">{m === "block" ? "Hard block" : "Pickups only"}</span>
                  <span className="text-muted-foreground">{SHIFT_RULE_MODE_LABELS[m].hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">{rule ? "Save rule" : "Add rule"}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
