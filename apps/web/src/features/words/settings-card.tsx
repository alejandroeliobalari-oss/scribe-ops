/**
 * Settings > Words (readiness WS6, docs/adr/0066). What the company calls the people it schedules,
 * where they work and who they work with, and a starter kit that sets words and default lists for
 * a kind of work (Medical scribes, Medical assistants). Level names live in Settings > Structure and
 * role names in Settings > Roles; they show here, read-only, with a link, so each word has one home.
 *
 * References (2026-12-20): VEED's Dictionary and Searchable's white-labelling page lay out "what it
 * says now" beside "what you want" as ruled rows, one field per row, so the words sit in a ruled
 * table (word | one | many). The kit picker is React Bits Pro onboarding-4's use-case tiles
 * (components/ui/option-tiles.tsx), and applying a kit previews every change first, as shift rules
 * and training steps do. React Bits Pro checked: onboarding-4 (used), forms-2 radio cards (same
 * pattern, onboarding-4's tile fits a two-line description better), wizard-4 (a multi-step
 * wizard, more than one choice needs).
 */
import * as React from "react";
import { Link } from "react-router";
import { ArrowRight, BookA, Check, RotateCcw } from "lucide-react";
import {
  MEDICAL_SCRIBE_WORDS,
  OWN_WORD_INFO,
  OWN_WORD_KEYS,
  STARTER_KITS,
  STARTER_KIT_INFO,
  cap,
  guessPlural,
  type OwnWordKey,
  type StarterKit,
  type Word,
  type Words,
} from "@scribe-ops/shared";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { OptionTiles } from "@/components/ui/option-tiles";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { useApplyKit, useKitPreview, useSaveWords, useWordsSettings } from "./api";

const errorText = (e: unknown) => {
  if (e instanceof ApiError) {
    const b = e.body as { message?: string } | null;
    if (b?.message) return b.message;
  }
  return "That didn't work. Check your connection and try again.";
};

export function WordsSettings() {
  const q = useWordsSettings();
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError || !q.data) return <QueryError message="Couldn't load your words." onRetry={() => q.refetch()} />;
  return (
    <>
      <KitCard words={q.data} />
      <WordsCard words={q.data} />
    </>
  );
}

// ---- Starter kit --------------------------------------------------------------------------------

function KitCard({ words }: { words: Words }) {
  const canEdit = useCan("settings");
  const inUse: StarterKit = words.kit ?? "medical_scribes";
  const [pick, setPick] = React.useState<StarterKit>(inUse);
  const [previewing, setPreviewing] = React.useState<StarterKit | null>(null);
  React.useEffect(() => setPick(inUse), [inUse]);
  return (
    <Card id="settings-starter-kit">
      <CardHeader>
        <CardTitle>Starter kit</CardTitle>
        <CardDescription>
          The words and lists for a kind of work. Applying one renames things and adds its credentials, a training path and shift rules as drafts. Nothing is deleted.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <OptionTiles
          name="starter-kit"
          label="Starter kit"
          value={pick}
          onValueChange={setPick}
          options={STARTER_KITS.map((k) => ({
            value: k,
            title: STARTER_KIT_INFO[k].name,
            description: STARTER_KIT_INFO[k].blurb,
            badge: k === inUse ? <Badge variant="outline">In use</Badge> : undefined,
            disabled: !canEdit,
          }))}
        />
        {canEdit && (
          <Button variant="outline" onClick={() => setPreviewing(pick)}>
            {pick === inUse ? `Apply ${STARTER_KIT_INFO[pick].name} again` : `Use ${STARTER_KIT_INFO[pick].name}`}
            <ArrowRight />
          </Button>
        )}
      </CardContent>
      {previewing && <KitDialog kit={previewing} onClose={() => setPreviewing(null)} />}
    </Card>
  );
}

/**
 * What a kit changes, then Apply. `choosing` is first-run setup (docs/adr/0072): a kit that changes
 * nothing can still be picked, since picking it is the answer.
 */
export function KitDialog({ kit, onClose, onApplied, choosing = false }: { kit: StarterKit; onClose: () => void; onApplied?: () => void; choosing?: boolean }) {
  const preview = useKitPreview(kit);
  const apply = useApplyKit();
  const toast = useToast();
  const info = STARTER_KIT_INFO[kit];
  const p = preview.data;
  const nothing = p && !p.words.length && !p.addCredentials.length && !(p.path && !p.path.exists) && !p.rules.length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="kit-title" className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle id="kit-title">Use {info.name}?</DialogTitle>
        <DialogDescription>Here's everything that changes. Drafts wait for you to publish them.</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        {preview.isPending && <Skeleton className="h-40" />}
        {preview.isError && <QueryError message="Couldn't load what would change." onRetry={() => preview.refetch()} />}
        {p && (
          <>
            {nothing && (
              <Alert>
                <AlertDescription>Nothing changes: your words and lists already match {info.name}.</AlertDescription>
              </Alert>
            )}
            {p.words.length > 0 && (
              <section aria-labelledby="kit-words" className="space-y-2">
                <h3 id="kit-words" className="text-sm font-semibold">
                  Words, changed at once
                </h3>
                <ul className="divide-y rounded-control border text-sm">
                  {p.words.map((w) => (
                    <li key={`${w.label}-${w.from}`} className="grid grid-cols-[minmax(0,8rem)_1fr] gap-stack px-3 py-2 sm:grid-cols-[10rem_1fr]">
                      <span className="text-muted-foreground">{w.label}</span>
                      <span className="flex flex-wrap items-center gap-inner">
                        <span className="text-muted-foreground line-through">{w.from}</span>
                        <ArrowRight className="text-muted-foreground size-3.5" aria-label="becomes" />
                        <span className="font-medium">{w.to}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(p.addCredentials.length > 0 || p.skipCredentials.length > 0) && (
              <section aria-labelledby="kit-creds" className="space-y-1">
                <h3 id="kit-creds" className="text-sm font-semibold">
                  Credentials
                </h3>
                {p.addCredentials.length > 0 && <p className="text-sm">Adds {p.addCredentials.join(", ")}.</p>}
                {p.skipCredentials.length > 0 && <p className="text-muted-foreground text-sm">Already there, kept as they are: {p.skipCredentials.join(", ")}.</p>}
              </section>
            )}
            {p.path && (
              <section aria-labelledby="kit-path" className="space-y-1">
                <h3 id="kit-path" className="text-sm font-semibold">
                  Training path
                </h3>
                <p className="text-sm">
                  {p.path.exists
                    ? `${p.path.name} is already there, so it's left as it is.`
                    : `${p.path.name}, ${p.path.steps} steps, as a draft. Publish it in Training steps when it's right.`}
                </p>
              </section>
            )}
            {p.rules.length > 0 && (
              <section aria-labelledby="kit-rules" className="space-y-1">
                <h3 id="kit-rules" className="text-sm font-semibold">
                  Shift rules, added to the draft
                </h3>
                <ul className="list-disc space-y-0.5 pl-5 text-sm">
                  {p.rules.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <p className="text-muted-foreground text-sm">Nobody is blocked until you publish them in Shift rules, after the training path.</p>
              </section>
            )}
            {p.skipped.length > 0 && (
              <Alert>
                <AlertDescription>Left as they are, because your role can't change them: {p.skipped.join("; ")}.</AlertDescription>
              </Alert>
            )}
            {apply.isError && (
              <Alert variant="destructive">
                <AlertDescription>{errorText(apply.error)}</AlertDescription>
              </Alert>
            )}
          </>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          loading={apply.isPending}
          disabled={!p || (!!nothing && !choosing)}
          onClick={() =>
            apply.mutate(kit, {
              onSuccess: (r) => {
                const drafts = [r.pathId && p?.path && !p.path.exists ? "the training path" : null, r.rulesAdded ? "the shift rules" : null].filter(Boolean);
                toast(`${info.name} applied.${drafts.length ? ` Review and publish ${drafts.join(" and ")} when they're ready.` : ""}`);
                onApplied?.();
                onClose();
              },
            })
          }
        >
          Apply {info.name}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

// ---- Your words ---------------------------------------------------------------------------------

type Draft = Record<OwnWordKey, Word>;
const draftOf = (w: Words): Draft => ({ worker: w.worker, place: w.place, provider: w.provider });

function WordsCard({ words }: { words: Words }) {
  const canEdit = useCan("settings");
  const save = useSaveWords();
  const toast = useToast();
  const [draft, setDraft] = React.useState<Draft>(() => draftOf(words));
  React.useEffect(() => setDraft(draftOf(words)), [words]);
  const changed = OWN_WORD_KEYS.some((k) => draft[k].one.trim() !== words[k].one || draft[k].many.trim() !== words[k].many);
  const blank = OWN_WORD_KEYS.some((k) => !draft[k].one.trim() || !draft[k].many.trim());
  const set = (k: OwnWordKey, form: "one" | "many", v: string) =>
    setDraft((d) => {
      const before = d[k];
      // Typing the singular keeps the plural guessed, until someone types their own plural.
      const guessed = before.many === guessPlural(before.one);
      return { ...d, [k]: form === "one" ? { one: v, many: guessed ? guessPlural(v) : before.many } : { ...before, many: v } };
    });
  const preview = `${cap(draft.worker.many.trim() || words.worker.many)} · ${cap(draft.place.many.trim() || words.place.many)} · ${cap(draft.provider.many.trim() || words.provider.many)} · ${cap(draft.worker.one.trim() || words.worker.one)} portal`;

  return (
    <Card id="settings-words">
      <CardHeader>
        <CardTitle className="flex items-center gap-inner">
          <BookA className="text-muted-foreground size-4" aria-hidden />
          Your words
        </CardTitle>
        <CardDescription>What Roster calls things in menus, page titles and role labels. Write them as they read mid-sentence.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!changed || blank) return;
            const input = Object.fromEntries(OWN_WORD_KEYS.map((k) => [k, { one: draft[k].one.trim(), many: draft[k].many.trim() }]));
            save.mutate(input, { onSuccess: () => toast("Words saved.") });
          }}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Your words</caption>
              <thead>
                <tr className="text-muted-foreground border-b text-left text-xs">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Word
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    One
                  </th>
                  <th scope="col" className="py-2 pl-2 font-medium">
                    More than one
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {OWN_WORD_KEYS.map((k) => {
                  const def = MEDICAL_SCRIBE_WORDS[k];
                  const isDefault = draft[k].one.trim().toLowerCase() === def.one && draft[k].many.trim().toLowerCase() === def.many;
                  return (
                    <tr key={k} className="align-top">
                      <th scope="row" className="py-3 pr-3 text-left font-normal">
                        <span className="block font-medium">{OWN_WORD_INFO[k].label}</span>
                        <span className="text-muted-foreground block text-xs">{OWN_WORD_INFO[k].hint}</span>
                        {isDefault ? (
                          <span className="text-muted-foreground text-xs">Default</span>
                        ) : (
                          canEdit && (
                            <button type="button" onClick={() => setDraft((d) => ({ ...d, [k]: def }))} className="text-link inline-flex items-center gap-0.5 text-xs font-medium underline-offset-4 hover:underline">
                              <RotateCcw className="size-3" aria-hidden />
                              Back to “{def.one}”
                            </button>
                          )
                        )}
                      </th>
                      <td className="px-2 py-3">
                        <Input aria-label={`${OWN_WORD_INFO[k].label}, one`} value={draft[k].one} disabled={!canEdit} maxLength={40} onChange={(e) => set(k, "one", e.target.value)} className="min-w-32" />
                      </td>
                      <td className="py-3 pl-2">
                        <Input aria-label={`${OWN_WORD_INFO[k].label}, more than one`} value={draft[k].many} disabled={!canEdit} maxLength={40} onChange={(e) => set(k, "many", e.target.value)} className="min-w-32" />
                      </td>
                    </tr>
                  );
                })}
                <LinkedRow label="Levels" hint="Your structure's top and lowest levels." value={`${cap(words.client.one)}, ${cap(words.division.one)}`} to="/settings?page=structure" where="Structure" />
                <LinkedRow label="Manager roles" hint="The built-in roles' names." value={`${words.roles.account_manager}, ${words.roles.senior_chief}, ${words.roles.chief_scribe}`} to="/settings?page=roles" where="Roles" />
              </tbody>
            </table>
          </div>
          <p className="text-muted-foreground text-sm" aria-live="polite">
            <span className="font-medium">In the menu:</span> {preview}
          </p>
          <p className="text-muted-foreground text-xs">Menus, page titles, role labels and the portal use your words now. Longer sentences inside pages still say “scribe” for now.</p>
          {blank && <p className="text-destructive text-sm">Every word needs both forms.</p>}
          {save.isError && <p className="text-destructive text-sm">{errorText(save.error)}</p>}
          {canEdit && (
            <Button type="submit" variant="outline" loading={save.isPending} disabled={!changed || blank}>
              {changed ? "Save" : <><Check /> Saved</>}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function LinkedRow({ label, hint, value, to, where }: { label: string; hint: string; value: string; to: string; where: string }) {
  return (
    <tr className="align-top">
      <th scope="row" className="py-3 pr-3 text-left font-normal">
        <span className="block font-medium">{label}</span>
        <span className="text-muted-foreground block text-xs">{hint}</span>
      </th>
      <td colSpan={2} className={cn("px-2 py-3")}>
        <span className="block">{value}</span>
        <Link to={to} className="text-link text-xs font-medium underline-offset-4 hover:underline">
          Change in {where}
        </Link>
      </td>
    </tr>
  );
}
