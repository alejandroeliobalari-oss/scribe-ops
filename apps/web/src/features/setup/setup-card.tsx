/**
 * Set up your company (multi-company M4, docs/adr/0072): the checklist at the top of Today until
 * it's finished. Each step opens in place; the two questions (who you schedule for, the starter
 * kit) are answered here, the others open the page that does the work and tick themselves once the
 * company's data shows it. Any step can be skipped and picked up again.
 *
 * From React Bits Pro onboarding-3 (a getting-started checklist with progress), whose row styles
 * the kit already holds (pro.ts), with onboarding-4's OptionTiles for the questions. References
 * (2026-12-22): Searchable's "Getting started" (Refero) for one open step at a time with the
 * action inside it and "2 of 6 completed"; SavvyCal's guided setup (Mobbin) for skip beside do.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, CalendarPlus, CheckCircle2, ChevronDown, Circle, CircleMinus } from "lucide-react";
import {
  CLIENT_MODES,
  CLIENT_MODE_INFO,
  SETUP_STEPS,
  SETUP_STEP_INFO,
  STARTER_KITS,
  STARTER_KIT_INFO,
  setupStepTitle,
  type ClientMode,
  type SetupStepId,
  type SetupStepState,
  type StarterKit,
} from "@scribe-ops/shared";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { OptionTiles } from "@/components/ui/option-tiles";
import { itemTitle, rowsRuled } from "@/components/ui/pro";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/features/directory/shared";
import { useStructureChange } from "@/features/structure/api";
import { KitDialog } from "@/features/words/settings-card";
import { useMe } from "@/lib/auth";
import { useWords } from "@/lib/words";
import { cn } from "@/lib/utils";
import { setupProgressText, useSetup, useSetupActions } from "./api";

const STATE_WORD: Record<SetupStepState, string> = { todo: "To do", done: "Done", skipped: "Skipped" };

/** Where a second way of doing a step lives, or where its answer is changed later. */
const ALSO: Partial<Record<SetupStepId, { label: string; to: string }>> = { people: { label: "Add one at a time", to: "/scribes" } };
const CHANGE_LATER: Partial<Record<SetupStepId, { label: string; to: string }>> = {
  who: { label: "Change it in Structure", to: "/settings?page=structure" },
  kit: { label: "Change it in Words", to: "/settings?page=words" },
};

export function SetupCard() {
  const q = useSetup();
  const { finish } = useSetupActions();
  const { words } = useWords();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const card = useRef<HTMLDivElement>(null);
  const v = q.data;
  const firstTodo = v?.steps.find((s) => s.state === "todo")?.id ?? null;
  const asked = SETUP_STEPS.find((s) => s === params.get("setup")) ?? null;
  // One step open at a time: the one asked for or pressed, else the next to do. Moves on as steps are done.
  const [open, setOpen] = useState<SetupStepId | null | "next">(asked ?? "next");
  useEffect(() => setOpen(asked ?? "next"), [asked]);
  const last = useRef(firstTodo);
  useEffect(() => {
    if (last.current && last.current !== firstTodo) setOpen("next");
    last.current = firstTodo;
  }, [firstTodo]);
  const loaded = !!v;
  useEffect(() => {
    if (loaded && window.location.hash === "#setup") card.current?.scrollIntoView({ block: "start" });
  }, [loaded]);

  if (q.isPending) return <Skeleton className="h-72" />;
  if (q.isError) return <QueryError message="Couldn't load your setup steps." onRetry={() => q.refetch()} />;
  if (!v || v.finishedAt) return null;

  const close = (then?: () => void) =>
    finish.mutate(true, {
      onSuccess: () => {
        if (then) return then();
        toast("Setup put away.", { action: { label: "Undo", onClick: () => finish.mutate(false) } });
      },
      onError: (e) => toast(errorMessage(e), "error"),
    });

  if (!firstTodo) {
    return (
      <Card id="setup" ref={card} role="region" aria-labelledby="setup-title" className="scroll-mt-20">
        <CardHeader>
          <CardTitle>
            <h2 id="setup-title" className="flex items-center gap-inner">
              <CheckCircle2 className="text-success size-5 shrink-0" aria-hidden /> Your company is set up
            </h2>
          </CardTitle>
          <CardDescription>
            Next, add your {words.provider.many} and put your first shift on the calendar.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-inner">
          <Button loading={finish.isPending} onClick={() => close(() => navigate("/"))}>
            <CalendarPlus /> Open the calendar
          </Button>
          <Button asChild variant="outline">
            <Link to="/providers">Add {words.provider.many}</Link>
          </Button>
          <Button variant="ghost" disabled={finish.isPending} onClick={() => close()}>
            Close
          </Button>
        </CardContent>
      </Card>
    );
  }

  const shown = open === "next" ? firstTodo : open;
  return (
    <Card id="setup" ref={card} role="region" aria-labelledby="setup-title" className="scroll-mt-20">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-stack">
          <div className="min-w-0 flex-1 basis-64 space-y-1">
            <CardTitle>
              <h2 id="setup-title">Set up your company</h2>
            </CardTitle>
            <CardDescription>Do these in any order. Your progress is saved, so you can stop and come back.</CardDescription>
          </div>
          <Button variant="ghost" size="sm" loading={finish.isPending} onClick={() => close()}>
            Skip the rest
          </Button>
        </div>
        <Progress value={v.done} max={v.total} label={setupProgressText(v)} className="mt-2" />
      </CardHeader>
      <CardContent className="px-0 pb-0">
        <ol className={cn(rowsRuled, "border-t")} aria-label="Setup steps">
          {v.steps.map((s) => (
            <Step key={s.id} id={s.id} state={s.state} open={shown === s.id} onToggle={() => setOpen(shown === s.id ? null : s.id)} />
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function StateIcon({ state }: { state: SetupStepState }) {
  if (state === "done") return <CheckCircle2 className="text-success size-5 shrink-0" aria-hidden />;
  if (state === "skipped") return <CircleMinus className="text-muted-foreground size-5 shrink-0" aria-hidden />;
  return <Circle className="text-muted-foreground size-5 shrink-0" aria-hidden />;
}

function Step({ id, state, open, onToggle }: { id: SetupStepId; state: SetupStepState; open: boolean; onToggle: () => void }) {
  const { words } = useWords();
  return (
    <li>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`setup-${id}`}
          onClick={onToggle}
          className="hover:bg-muted focus-visible:ring-ring flex min-h-11 w-full items-center gap-stack px-6 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset max-md:px-4"
        >
          <StateIcon state={state} />
          <span className={cn(itemTitle, "min-w-0 flex-1", state !== "todo" && "text-muted-foreground")}>{setupStepTitle(id, words)}</span>
          <span className={cn("text-muted-foreground text-xs", state === "todo" && "sr-only")}>{STATE_WORD[state]}</span>
          <ChevronDown className={cn("text-muted-foreground size-4 shrink-0 transition-transform duration-fast", open && "rotate-180")} aria-hidden />
        </button>
      </h3>
      <div id={`setup-${id}`} hidden={!open} className="space-y-4 pr-6 pb-5 pl-14 max-md:pr-4 max-md:pl-4">
        {open && <StepBody id={id} state={state} />}
      </div>
    </li>
  );
}

function StepBody({ id, state }: { id: SetupStepId; state: SetupStepState }) {
  const { words } = useWords();
  const me = useMe();
  const { mark } = useSetupActions();
  const toast = useToast();
  const info = SETUP_STEP_INFO[id];
  const can = me.permissions.includes(info.needs);
  const set = (to: SetupStepState) => mark.mutate({ step: id, state: to }, { onError: (e) => toast(errorMessage(e), "error") });
  const later = CHANGE_LATER[id];
  const also = ALSO[id];
  // The two questions are answered here, so their own Save sits beside Skip.
  const asks = can && state !== "done" && !info.action;
  const skip = state === "todo" && (
    <Button size="sm" variant="ghost" disabled={mark.isPending} onClick={() => set("skipped")}>
      Skip for now
    </Button>
  );
  return (
    <>
      <p className="text-muted-foreground max-w-[70ch] text-sm">{info.blurb(words)}</p>
      {!can && <p className="text-sm">Your role can't do this step. Ask a manager who can, or skip it for now.</p>}
      {asks && id === "who" && <WhoQuestion>{skip}</WhoQuestion>}
      {asks && id === "kit" && <KitQuestion>{skip}</KitQuestion>}
      <div className="flex flex-wrap items-center gap-inner empty:hidden">
        {can && info.action && info.to && (
          <Button asChild size="sm" variant={state === "done" ? "outline" : "default"}>
            <Link to={info.to}>
              {info.action(words)} <ArrowRight />
            </Link>
          </Button>
        )}
        {can && also && (
          <Button asChild size="sm" variant="outline">
            <Link to={also.to}>{also.label}</Link>
          </Button>
        )}
        {can && later && state === "done" && (
          <Button asChild size="sm" variant="outline">
            <Link to={later.to}>
              {later.label} <ArrowRight />
            </Link>
          </Button>
        )}
        {state === "todo" && (
          <>
            {info.action && can && (
              <Button size="sm" variant="ghost" disabled={mark.isPending} onClick={() => set("done")}>
                Mark as done
              </Button>
            )}
            {!asks && skip}
          </>
        )}
        {state === "skipped" && (
          <Button size="sm" variant="ghost" disabled={mark.isPending} onClick={() => set("todo")}>
            Put back on the list
          </Button>
        )}
      </div>
    </>
  );
}

/** Asked before the kit and the structure, because it decides whether there's a Client level at all (docs/adr/0070). */
function WhoQuestion({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ClientMode | null>(null);
  const { setShape } = useStructureChange();
  const { mark } = useSetupActions();
  const toast = useToast();
  return (
    <div className="space-y-4">
      <OptionTiles
        name="setup-who"
        label="Who do you schedule staff for?"
        className="lg:grid-cols-3"
        value={mode}
        onValueChange={setMode}
        options={CLIENT_MODES.map((m) => ({ value: m, title: CLIENT_MODE_INFO[m].label, description: CLIENT_MODE_INFO[m].description }))}
      />
      <div className="flex flex-wrap items-center gap-inner">
        <Button
          size="sm"
          disabled={!mode}
          loading={setShape.isPending || mark.isPending}
          onClick={() =>
            mode &&
            setShape.mutate(mode, {
              onSuccess: () => mark.mutate({ step: "who", state: "done" }),
              onError: (e) => toast(errorMessage(e), "error"),
            })
          }
        >
          Save answer
        </Button>
        {children}
      </div>
    </div>
  );
}

function KitQuestion({ children }: { children: React.ReactNode }) {
  const [kit, setKit] = useState<StarterKit | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const { mark } = useSetupActions();
  return (
    <div className="space-y-4">
      <OptionTiles
        name="setup-kit"
        label="Starter kit"
        value={kit}
        onValueChange={setKit}
        options={STARTER_KITS.map((k) => ({ value: k, title: STARTER_KIT_INFO[k].name, description: STARTER_KIT_INFO[k].blurb }))}
      />
      <div className="flex flex-wrap items-center gap-inner">
        <Button size="sm" disabled={!kit} onClick={() => setPreviewing(true)}>
          See what it changes
        </Button>
        {children}
      </div>
      {kit && previewing && <KitDialog kit={kit} choosing onApplied={() => mark.mutate({ step: "kit", state: "done" })} onClose={() => setPreviewing(false)} />}
    </div>
  );
}
