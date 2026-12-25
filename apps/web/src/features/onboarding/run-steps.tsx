/**
 * The outcome of New hire in one step (ONB3) or New chief setup (ONB5): each step as done, skipped,
 * waiting for a send in Gmail, or failed with Try again (docs/adr/0042).
 */
import { AlertTriangle, CheckCircle2, CircleSlash, Mail, RotateCcw } from "lucide-react";
import { ONBOARDING_STEP_LABELS, canRetry, type OnboardingRunView, type OnboardingStep } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import { cn } from "@/lib/utils";
import { onboardingError, useRetryStep } from "./api";
import { GmailMark } from "@/components/ui/brand-marks";

const ICON = {
  done: { icon: CheckCircle2, cls: "text-success", label: "Done" },
  skipped: { icon: CircleSlash, cls: "text-muted-foreground", label: "Skipped" },
  needs_manual: { icon: Mail, cls: "text-warning-foreground", label: "Needs you" },
  failed: { icon: AlertTriangle, cls: "text-destructive", label: "Didn't work" },
} as const;

function StepRow({ run, step, onUpdated }: { run: OnboardingRunView; step: OnboardingStep; onUpdated?: (r: OnboardingRunView) => void }) {
  const retry = useRetryStep();
  const toast = useToast();
  const s = ICON[step.status];
  const Icon = s.icon;
  return (
    <li className="flex items-start gap-stack py-2" data-step={step.key} data-status={step.status}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", s.cls)} aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">
          {ONBOARDING_STEP_LABELS[step.key]} <span className="sr-only">: {s.label}</span>
        </p>
        {step.detail && <p className="text-muted-foreground text-sm">{step.detail}</p>}
        <div className="flex flex-wrap gap-inner">
          {step.composeUrl && (
            <Button size="sm" variant="outline" asChild>
              <a href={step.composeUrl} target="_blank" rel="noreferrer">
                <GmailMark /> Open in Gmail
              </a>
            </Button>
          )}
          {canRetry(step) && (
            <Button
              size="sm"
              variant="ghost"
              loading={retry.isPending}
              onClick={() =>
                retry.mutate(
                  { runId: run.id, step: step.key },
                  {
                    onSuccess: (r) => {
                      onUpdated?.(r);
                      const now = r.steps.find((x) => x.key === step.key);
                      toast(now?.status === "done" ? "Done." : "Tried again. It still needs you.");
                    },
                    onError: (e) => toast(onboardingError(e)),
                  },
                )
              }
            >
              <RotateCcw /> Try again
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

export function RunSteps({ run, onUpdated }: { run: OnboardingRunView; onUpdated?: (r: OnboardingRunView) => void }) {
  return (
    <ol className="divide-y" aria-label={`Steps for ${run.subjectName}`}>
      {run.steps.map((s) => (
        <StepRow key={s.key} run={run} step={s} onUpdated={onUpdated} />
      ))}
    </ol>
  );
}
