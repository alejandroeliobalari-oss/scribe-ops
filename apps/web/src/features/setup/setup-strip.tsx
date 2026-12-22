/**
 * "Setup, step 5 of 8" above the page a step opens (docs/adr/0072), so the person knows why
 * they're there, sees the step tick, and can go on to the next one without hunting for the list.
 */
import { Link, useLocation } from "react-router";
import { ArrowRight, CheckCircle2, ListChecks } from "lucide-react";
import { SETUP_STEPS, setupStepTitle, type SetupStepId } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useWords } from "@/lib/words";
import { setupProgressText, useSetup, useSetupFollowsWork } from "./api";

const SETTINGS_STEP: Record<string, SetupStepId> = { company: "details", structure: "structure", words: "kit", team: "managers", email: "email" };

export function stepForPage(pathname: string, search: string): SetupStepId | null {
  if (pathname === "/sites") return "sites";
  if (pathname === "/import" || pathname === "/scribes") return "people";
  if (pathname === "/settings") return SETTINGS_STEP[new URLSearchParams(search).get("page") ?? ""] ?? null;
  return null;
}

export function SetupStrip() {
  const { pathname, search } = useLocation();
  const step = stepForPage(pathname, search);
  if (pathname === "/") return <CalendarStrip />;
  return step && <Strip step={step} />;
}

const frame = "bg-card mb-4 flex flex-wrap items-center gap-x-stack gap-y-inner rounded-card border px-4 py-3 text-sm";

/** The Calendar isn't a step, but it's where people look first: how far setup is, and the way back. */
function CalendarStrip() {
  const setup = useSetup().data;
  if (!setup) return null;
  return (
    <section aria-label="Setup" data-print="hide" className={frame}>
      <ListChecks className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 basis-48">
        <span className="font-medium">Set up your company:</span> <span className="text-muted-foreground">{setupProgressText(setup)}</span>
      </p>
      <Button asChild size="sm" variant="outline">
        <Link to="/today#setup">
          Continue setup <ArrowRight />
        </Link>
      </Button>
    </section>
  );
}

function Strip({ step }: { step: SetupStepId }) {
  const { words } = useWords();
  const setup = useSetup().data;
  useSetupFollowsWork();
  const state = setup?.steps.find((s) => s.id === step)?.state;
  if (!setup || !state) return null;
  const done = state === "done";
  const next = setup.steps.find((s) => s.state === "todo" && s.id !== step);
  return (
    <section aria-label="Setup" data-print="hide" className={frame}>
      {done ? <CheckCircle2 className="text-success size-4 shrink-0" aria-hidden /> : <ListChecks className="text-muted-foreground size-4 shrink-0" aria-hidden />}
      <p className="min-w-0 flex-1 basis-48" aria-live="polite">
        <span className="text-muted-foreground">
          Setup, step {SETUP_STEPS.indexOf(step) + 1} of {setup.total}
          {done ? ", done" : ""}:
        </span>{" "}
        <span className="font-medium">{setupStepTitle(step, words)}</span>
      </p>
      <Button asChild size="sm" variant={done ? "default" : "outline"}>
        <Link to={done && next ? `/today?setup=${next.id}#setup` : "/today#setup"}>
          {done && next ? "Next step" : "Back to setup"} <ArrowRight />
        </Link>
      </Button>
    </section>
  );
}
