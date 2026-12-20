/**
 * A Scribe's training steps on their profile (docs/adr/0057): every step of the version they
 * started on, who does it, when it's due, and a tick for managers. Rows use React Bits Pro's
 * checklist rows (onboarding-3) through the kit. Starting picks a path when there is more than one.
 */
import { useState } from "react";
import { ListChecks } from "lucide-react";
import { STEP_WHO_LABELS, type FirstWeekView } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { itemContent, itemDescription, itemRow, itemTitle, rowsRuled } from "@/components/ui/pro";
import { cn } from "@/lib/utils";
import { formatDate } from "@/features/directory/shared";
import { useTrainingPaths } from "@/features/training-steps/api";
import { onboardingError, useStartFirstWeek, useTickStepFor } from "./api";
import { useWords } from "@/lib/words";

export function TrainingStepsCard({ scribeId, firstWeek }: { scribeId: string; firstWeek: FirstWeekView | null }) {
  const words = useWords();
  const start = useStartFirstWeek(scribeId);
  const tick = useTickStepFor(scribeId);
  const paths = useTrainingPaths();
  const toast = useToast();
  const startable = (paths.data ?? []).filter((p) => p.published);
  const [pathId, setPathId] = useState("");
  const chosen = pathId || startable.find((p) => p.isDefault)?.id || startable[0]?.id || "";
  const w = firstWeek;
  return (
    <Card data-testid="training-steps-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <ListChecks className="size-4" aria-hidden /> Training steps
        </CardTitle>
        <CardDescription>
          {w ? (
            <>
              {w.pathName}, version {w.versionNumber}. {w.done} of {w.total} done{w.completedAt ? `; their own steps finished ${formatDate(w.completedAt.slice(0, 10))}` : ""}.
              {w.latestNumber > w.versionNumber && ` They keep this version; new starts get version ${w.latestNumber}.`}
            </>
          ) : (
            "No training steps started for this scribe."
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {w ? (
          <>
            <Progress value={w.total ? (w.done / w.total) * 100 : 100} aria-label={`Training steps: ${w.done} of ${w.total} done`} />
            <ul className={rowsRuled}>
              {w.items.map((i) => (
                <li key={i.key} className={cn(itemRow, "items-start")}>
                  <Checkbox
                    className="mt-0.5"
                    aria-label={i.label}
                    checked={i.done}
                    disabled={i.auto || tick.isPending}
                    onChange={(e) => tick.mutate({ item: i.key, done: e.target.checked }, { onError: (err) => toast(onboardingError(err)) })}
                  />
                  <div className={itemContent}>
                    <p className={cn(itemTitle, !i.done && "text-muted-foreground")}>{i.label}</p>
                    <p className={itemDescription}>
                      {i.who === "worker" ? words.Worker : STEP_WHO_LABELS[i.who]}
                      {i.signoffs && ` · ${i.signoffs.done} of ${i.signoffs.needed} full sign-offs`}
                      {i.auto && " · Roster ticked this"}
                      {!i.done && i.dueOn && ` · due ${formatDate(i.dueOn)}`}
                    </p>
                  </div>
                  {i.overdue && <Badge variant="attention">Overdue</Badge>}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="flex flex-wrap items-end gap-inner">
            {startable.length > 1 && (
              <label className="grid gap-1 text-sm">
                <span className="text-muted-foreground">Path</span>
                <NativeSelect value={chosen} onChange={(e) => setPathId(e.target.value)} aria-label="Training path">
                  {startable.map((p) => (
                    <NativeSelectOption key={p.id} value={p.id}>
                      {p.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
            )}
            <Button size="sm" variant="outline" loading={start.isPending} onClick={() => start.mutate(chosen || undefined, { onSuccess: () => toast("It's on their portal now."), onError: (e) => toast(onboardingError(e)) })}>
              Start training steps
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
