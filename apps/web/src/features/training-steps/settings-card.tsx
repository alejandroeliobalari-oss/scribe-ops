/**
 * Settings > Training steps (readiness WS4, docs/adr/0057). Each path's steps, in order: edit a
 * draft (saved as you go), preview what changes and who keeps the version they're on, then publish.
 *
 * React Bits Pro checked (2026-12-19): list-4 "Reorderable publishing queue" is a fixed-height demo
 * screen with pointer dragging, so only its row styles are used (through the kit); steps move with
 * Move up / Move down buttons, which also work by keyboard and on phones. onboarding-3's checklist
 * rows style the profile card.
 */
import * as React from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import {
  AUTO_CHECKS,
  AUTO_CHECK_LABELS,
  STEP_KINDS,
  STEP_KIND_LABELS,
  STEP_WHO,
  STEP_WHO_LABELS,
  TrainingStepInput,
  stepIdFor,
  type StepChange,
  type TrainingPathView,
  type TrainingStep,
} from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, NumberField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { SaveStatus } from "@/components/ui/save-status";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { itemContent, itemDescription, itemMeta, itemRow, itemTitle, rowsRuled } from "@/components/ui/pro";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { formatDate } from "@/features/directory/shared";
import { useRequirements } from "@/features/attendance/api";
import { useArchivePath, useCreatePath, useDiscardDraft, usePublish, usePublishPreview, useSaveDraft, useTrainingPaths, useUpdatePath } from "./api";
import { useWords } from "@/lib/words";

const errorText = (e: unknown) => {
  if (e instanceof ApiError) {
    const b = e.body as { message?: string; issues?: { message?: string }[] } | null;
    if (b?.message) return b.message;
  }
  return "Something went wrong. Try again.";
};

export function TrainingStepsSettings() {
  const q = useTrainingPaths();
  const [pathId, setPathId] = React.useState<string | null>(null);
  if (q.isPending) return <Skeleton className="h-64" />;
  const paths = q.data ?? [];
  const current = paths.find((p) => p.id === pathId) ?? paths[0];
  return (
    <>
      <PathsCard paths={paths} currentId={current?.id ?? null} onPick={setPathId} />
      {current && <StepsCard key={current.id} path={current} />}
    </>
  );
}

// ---- Paths ----------------------------------------------------------------------------------

function PathsCard({ paths, currentId, onPick }: { paths: TrainingPathView[]; currentId: string | null; onPick: (id: string) => void }) {
  const create = useCreatePath();
  const update = useUpdatePath();
  const archive = useArchivePath();
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = React.useState("");
  const current = paths.find((p) => p.id === currentId);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Training paths</CardTitle>
        <CardDescription>Each path is a list of steps a new person works through. New hires start on the default path unless you pick another.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="flex flex-wrap gap-inner" aria-label="Training paths">
          {paths.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className={cn("rounded-control border px-3 py-1.5 text-sm pointer-coarse:min-h-touch", p.id === currentId && "selected-pill font-medium")}
                aria-pressed={p.id === currentId}
                onClick={() => onPick(p.id)}
              >
                {p.name}
                {p.isDefault && <span className="text-muted-foreground"> · default</span>}
                {p.draft && <span className="text-muted-foreground"> · draft</span>}
              </button>
            </li>
          ))}
        </ul>
        {current && (
          <div className="flex flex-wrap gap-inner">
            {!current.isDefault && current.published && (
              <Button size="sm" variant="outline" loading={update.isPending} onClick={() => update.mutate({ id: current.id, isDefault: true }, { onSuccess: () => toast(`New hires now start on ${current.name}.`), onError: (e) => toast(errorText(e)) })}>
                Make default
              </Button>
            )}
            <RenamePath key={current.id} id={current.id} name={current.name} />
            {!current.isDefault && (
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  if (!(await confirm({ title: `Archive ${current.name}?`, description: "It leaves this list and new hires can't start on it. People already on it keep their steps.", confirmLabel: "Archive path", destructive: true }))) return;
                  archive.mutate(current.id, { onSuccess: () => toast("Path archived."), onError: (e) => toast(errorText(e)) });
                }}
              >
                <Trash2 /> Archive
              </Button>
            )}
          </div>
        )}
        <form
          className="flex flex-wrap items-end gap-inner"
          data-no-dirty
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            create.mutate(name.trim(), {
              onSuccess: (r) => {
                setName("");
                onPick(r.id);
                toast("Path added as a draft, starting from the default path's steps.");
              },
              onError: (err) => toast(errorText(err)),
            });
          }}
        >
          <Field label="New path name" className="min-w-56 flex-1">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Example: Float scribe" data-no-dirty />
          </Field>
          <Button type="submit" variant="outline" loading={create.isPending} disabled={!name.trim()}>
            <Plus /> Add path
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function RenamePath({ id, name }: { id: string; name: string }) {
  const update = useUpdatePath();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [value, setValue] = React.useState(name);
  if (!open)
    return (
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Pencil /> Rename
      </Button>
    );
  return (
    <form
      className="flex flex-wrap items-end gap-inner"
      data-no-dirty
      onSubmit={(e) => {
        e.preventDefault();
        const next = value.trim();
        if (!next || next === name) return setOpen(false);
        update.mutate({ id, name: next }, { onSuccess: () => setOpen(false), onError: (err) => toast(errorText(err)) });
      }}
    >
      <Field label="Path name">
        <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={60} autoFocus data-no-dirty />
      </Field>
      <Button type="submit" size="sm" variant="outline" loading={update.isPending}>
        Rename
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </form>
  );
}

// ---- Steps ----------------------------------------------------------------------------------

function StepsCard({ path }: { path: TrainingPathView }) {
  const words = useWords();
  const save = useSaveDraft();
  const discard = useDiscardDraft();
  const toast = useToast();
  const confirm = useConfirm();
  const reqs = useRequirements();
  const [editing, setEditing] = React.useState<{ step: TrainingStep | null; index: number } | null>(null);
  const draft = path.draft;
  const steps = (draft ?? path.published)?.steps ?? [];
  const reqName = (id: string | null) => reqs.data?.types.find((t) => t.id === id)?.name ?? "a requirement";

  const write = (next: TrainingStep[]) => save.mutate({ id: path.id, steps: next }, { onError: (e) => toast(errorText(e)) });
  const move = (i: number, by: -1 | 1) => {
    const next = [...steps];
    const [s] = next.splice(i, 1);
    next.splice(i + by, 0, s!);
    write(next);
  };

  return (
    <Card data-testid="training-steps-editor">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-stack">
          {path.name} steps
          {draft ? <Badge variant="attention">Draft, version {draft.number}</Badge> : path.published && <Badge variant="secondary">Version {path.published.number}, published</Badge>}
        </CardTitle>
        <CardDescription>
          {draft
            ? "Changes save as a draft as you make them. Nobody sees them until you publish."
            : path.published
              ? `Published ${path.published.publishedAt ? formatDate(path.published.publishedAt.slice(0, 10)) : ""}${path.published.publishedByName ? ` by ${path.published.publishedByName}` : ""}. Edit to start a draft.`
              : "Not published yet."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ol className={rowsRuled} aria-label={`${path.name} steps`}>
          {steps.map((s, i) => (
            <li key={s.id} className={cn(itemRow, "items-start")}>
              <span className={cn(itemMeta, "w-6 pt-0.5 text-right")} aria-hidden>
                {i + 1}.
              </span>
              <div className={itemContent}>
                <p className={itemTitle}>{s.title}</p>
                <p className={itemDescription}>{summary(s, reqName, words.Worker)}</p>
              </div>
              {draft && (
                <div className="flex items-center gap-1">
                  <Button size="icon-sm" variant="ghost" aria-label={`Move ${s.title} up`} disabled={i === 0 || save.isPending} onClick={() => move(i, -1)}>
                    <ArrowUp />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Move ${s.title} down`} disabled={i === steps.length - 1 || save.isPending} onClick={() => move(i, 1)}>
                    <ArrowDown />
                  </Button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Edit ${s.title}`} onClick={() => setEditing({ step: s, index: i })}>
                    <Pencil />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove ${s.title}`}
                    disabled={steps.length === 1 || save.isPending}
                    onClick={async () => {
                      if (await confirm({ title: `Remove "${s.title}"?`, description: "It leaves the draft. People already on a published version keep it.", confirmLabel: "Remove step", destructive: true })) write(steps.filter((_, j) => j !== i));
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap items-center gap-inner">
          {draft ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setEditing({ step: null, index: steps.length })}>
                <Plus /> Add step
              </Button>
              <Button
                size="sm"
                variant="ghost"
                loading={discard.isPending}
                onClick={async () => {
                  if (await confirm({ title: "Throw the draft away?", description: path.published ? `Steps go back to version ${path.published.number}.` : "This path has no published version yet.", confirmLabel: "Discard draft", destructive: true }))
                    discard.mutate(path.id, { onError: (e) => toast(errorText(e)) });
                }}
              >
                Discard draft
              </Button>
              <SaveStatus status={save.status} />
            </>
          ) : (
            <Button size="sm" variant="outline" loading={save.isPending} onClick={() => write(steps)}>
              <Pencil /> Edit steps
            </Button>
          )}
        </div>

        {draft && <PublishPanel path={path} />}

        {path.running.length > 0 && (
          <p className="text-muted-foreground text-sm">
            Partway through now: {path.running.map((r) => `${r.count} on version ${r.versionNumber}`).join(", ")}.
          </p>
        )}
      </CardContent>
      {editing && (
        <StepDialog
          step={editing.step}
          taken={steps.filter((s) => s.id !== editing.step?.id).map((s) => s.id)}
          requirementTypes={reqs.data?.types ?? []}
          onClose={() => setEditing(null)}
          onSave={(s) => {
            const next = [...steps];
            if (editing.step) next[editing.index] = s;
            else next.push(s);
            write(next);
            setEditing(null);
          }}
        />
      )}
    </Card>
  );
}

function summary(s: TrainingStep, reqName: (id: string | null) => string, workerWord: string): string {
  const parts = [STEP_KIND_LABELS[s.kind].label, s.who === "worker" ? workerWord : STEP_WHO_LABELS[s.who]];
  if (s.kind === "automatic" && s.check) parts.push(`ticks when ${AUTO_CHECK_LABELS[s.check]}`);
  if (s.kind === "upload") parts.push(`done when ${reqName(s.requirementTypeId)} is on file`);
  if (s.kind === "booked_shifts") parts.push(`${s.shiftsNeeded} training shift${s.shiftsNeeded === 1 ? "" : "s"}`);
  if (s.signoff) parts.push(`${s.signoff.needed} full sign-offs on ${s.signoff.items.length} items`);
  if (s.dueDay != null) parts.push(s.dueDay === 0 ? "due on day one" : `due ${s.dueDay} day${s.dueDay === 1 ? "" : "s"} after start`);
  if (s.who === "worker" && s.selfTick && s.kind !== "booked_shifts") parts.push("the scribe can tick it");
  return parts.join(" · ");
}

// ---- Publish ----------------------------------------------------------------------------------

const CHANGE_WORDS: Record<StepChange["change"], string> = { added: "Added", removed: "Removed", changed: "Changed", moved: "Moved" };

function PublishPanel({ path }: { path: TrainingPathView }) {
  const preview = usePublishPreview(path.id, path.draft?.updatedAt);
  const publish = usePublish();
  const toast = useToast();
  const confirm = useConfirm();
  const p = preview.data;
  return (
    <section aria-labelledby={`preview-${path.id}`} className="space-y-3 rounded-control border p-3">
      <h3 id={`preview-${path.id}`} className="text-sm font-semibold">
        Before you publish
      </h3>
      {!p ? (
        <Skeleton className="h-16" />
      ) : (
        <>
          {p.changes.length ? (
            <ul className="space-y-1 text-sm">
              {p.changes.map((c) => (
                <li key={`${c.change}-${c.id}`}>
                  <span className="font-medium">{CHANGE_WORDS[c.change]}:</span> {c.title}
                  {c.fields.length > 0 && <span className="text-muted-foreground"> ({c.fields.join(", ")})</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">No changes from the published version yet.</p>
          )}
          <Alert>
            <AlertDescription>
              New starts get version {p.nextNumber}.{" "}
              {p.keepTheirs.length
                ? p.keepTheirs.map((k) => `${k.count} ${k.count === 1 ? "person" : "people"} partway through version ${k.versionNumber} keep it (${k.names.join(", ")}${k.count > k.names.length ? ", …" : ""}).`).join(" ")
                : "Nobody is partway through, so nobody keeps an older version."}
            </AlertDescription>
          </Alert>
          <Button
            size="sm"
            loading={publish.isPending}
            disabled={!p.changes.length && !!path.published}
            onClick={async () => {
              if (!(await confirm({ title: `Publish version ${p.nextNumber} of ${path.name}?`, description: "New starts get these steps. People partway through keep the version they're on.", confirmLabel: "Publish" }))) return;
              publish.mutate(path.id, { onSuccess: (v) => toast(`Version ${v.number} published.`), onError: (e) => toast(errorText(e)) });
            }}
          >
            Publish version {p.nextNumber}
          </Button>
        </>
      )}
    </section>
  );
}

// ---- One step ---------------------------------------------------------------------------------

function StepDialog({
  step,
  taken,
  requirementTypes,
  onClose,
  onSave,
}: {
  step: TrainingStep | null;
  taken: string[];
  requirementTypes: { id: string; name: string }[];
  onClose: () => void;
  onSave: (s: TrainingStep) => void;
}) {
  const words = useWords();
  const [title, setTitle] = React.useState(step?.title ?? "");
  const [hint, setHint] = React.useState(step?.hint ?? "");
  const [kind, setKind] = React.useState<TrainingStep["kind"]>(step?.kind ?? "task");
  const [who, setWho] = React.useState<TrainingStep["who"]>(step?.who ?? "worker");
  const [dueDay, setDueDay] = React.useState<number | "">(step?.dueDay ?? "");
  const [selfTick, setSelfTick] = React.useState(step?.selfTick ?? true);
  const [link, setLink] = React.useState(step?.link ?? "");
  const [check, setCheck] = React.useState<string>(step?.check ?? AUTO_CHECKS[0]);
  const [req, setReq] = React.useState(step?.requirementTypeId ?? requirementTypes[0]?.id ?? "");
  const [shifts, setShifts] = React.useState<number | "">(step?.shiftsNeeded ?? 1);
  const [hasSignoff, setHasSignoff] = React.useState(!!step?.signoff);
  const [items, setItems] = React.useState((step?.signoff?.items ?? []).join("\n"));
  const [needed, setNeeded] = React.useState<number | "">(step?.signoff?.needed ?? 3);
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const submit = () => {
    const parsed = TrainingStepInput.safeParse({
      id: step?.id ?? stepIdFor(title, taken),
      title,
      hint: hint || null,
      kind,
      who,
      dueDay: dueDay === "" ? null : dueDay,
      selfTick: who === "worker" ? selfTick : false,
      link: link.trim() || null,
      check: kind === "automatic" ? check : null,
      requirementTypeId: kind === "upload" ? req || null : null,
      shiftsNeeded: kind === "booked_shifts" ? (shifts === "" ? null : shifts) : null,
      signoff:
        kind === "approval" && who === "trainer" && hasSignoff
          ? {
              items: items
                .split("\n")
                .map((x) => x.trim())
                .filter(Boolean),
              needed: needed === "" ? 1 : needed,
            }
          : null,
    });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "title"), i.message])));
      return;
    }
    onSave(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="step-dialog-title" className="sm:max-w-lg">
      <form
        className="contents"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <DialogHeader>
          <DialogTitle id="step-dialog-title">{step ? "Edit step" : "Add step"}</DialogTitle>
          <DialogDescription>Saved to the draft. Nobody sees it until you publish.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-stack">
          <Field label="Step" error={errors.title}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} autoFocus />
          </Field>
          <Field label="Hint" optional hint="One line under the step. No patient information." error={errors.hint}>
            <Textarea value={hint} onChange={(e) => setHint(e.target.value)} maxLength={200} rows={2} />
          </Field>
          <div className="grid gap-stack sm:grid-cols-2">
            <Field label="Kind" hint={STEP_KIND_LABELS[kind].hint}>
              <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as TrainingStep["kind"])}>
                {STEP_KINDS.map((k) => (
                  <NativeSelectOption key={k} value={k}>
                    {STEP_KIND_LABELS[k].label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Who does it">
              <NativeSelect value={who} onChange={(e) => setWho(e.target.value as TrainingStep["who"])}>
                {STEP_WHO.map((w) => (
                  <NativeSelectOption key={w} value={w}>
                    {w === "worker" ? words.Worker : STEP_WHO_LABELS[w]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
          {kind === "automatic" && (
            <Field label="Roster ticks it when" error={errors.check}>
              <NativeSelect value={check} onChange={(e) => setCheck(e.target.value)}>
                {AUTO_CHECKS.map((c) => (
                  <NativeSelectOption key={c} value={c}>
                    {AUTO_CHECK_LABELS[c]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          {kind === "upload" && (
            <Field label="Requirement on file" hint="From Settings > Attendance, Scribe requirements." error={errors.requirementTypeId}>
              <NativeSelect value={req} onChange={(e) => setReq(e.target.value)}>
                {requirementTypes.length === 0 && <NativeSelectOption value="">Add a requirement first</NativeSelectOption>}
                {requirementTypes.map((t) => (
                  <NativeSelectOption key={t.id} value={t.id}>
                    {t.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          {kind === "booked_shifts" && (
            <Field label="Training shifts booked" error={errors.shiftsNeeded}>
              <NumberField value={shifts} onValueChange={setShifts} min={1} max={40} />
            </Field>
          )}
          <Field label={kind === "form_link" ? "Form link" : "Link"} optional={kind !== "form_link"} hint="A Roster page like /library, or an https:// link." error={errors.link}>
            <Input value={link} onChange={(e) => setLink(e.target.value)} maxLength={500} inputMode="url" />
          </Field>
          <Field label="Due" optional hint="Days after they start. Leave empty for no due day." error={errors.dueDay}>
            <NumberField value={dueDay} onValueChange={setDueDay} min={0} max={365} unit="days" />
          </Field>
          {who === "worker" && (
            <label className="flex min-h-9 cursor-pointer items-center gap-stack text-sm">
              <Checkbox checked={selfTick} onChange={(e) => setSelfTick(e.target.checked)} />
              <span>The scribe can tick it themselves</span>
            </label>
          )}
          {kind === "approval" && who === "trainer" && (
            <fieldset className="grid gap-stack">
              <label className="flex min-h-9 cursor-pointer items-center gap-stack text-sm">
                <Checkbox checked={hasSignoff} onChange={(e) => setHasSignoff(e.target.checked)} />
                <span>The trainer signs off training shifts with a checklist</span>
              </label>
              {hasSignoff && (
                <>
                  <Field label="Sign-off checklist, one item per line" error={errors.signoff}>
                    <Textarea value={items} onChange={(e) => setItems(e.target.value)} rows={4} />
                  </Field>
                  <Field label="Full sign-offs to finish this step" hint="Also when Roster suggests a Solo From date.">
                    <NumberField value={needed} onValueChange={setNeeded} min={1} max={20} />
                  </Field>
                </>
              )}
            </fieldset>
          )}
          {errors[""] && <p className="text-destructive text-sm">{errors[""]}</p>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">{step ? "Save step" : "Add step"}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
