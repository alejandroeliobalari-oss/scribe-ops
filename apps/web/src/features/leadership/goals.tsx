/**
 * Division goals (SEN3, docs/adr/0048): a target on an existing metric per Division, with this
 * week's (or month's) number and the last 6 weeks. Shown on Leadership > Goals, Metrics, Today
 * and in the weekly check-in pack.
 */
import { useState } from "react";
import { Pencil, Plus, Target, Trash2 } from "lucide-react";
import {
  formatGoalValue,
  GOAL_METRIC_LABEL,
  GOAL_METRICS,
  GOAL_STATUS_LABEL,
  type GoalMetric,
  type GoalPeriod,
  type GoalProgress,
  type GoalStatus,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { leadershipError, useGoals, useLeadershipActions } from "./api";

export const GOAL_TONE: Record<GoalStatus, BadgeVariant> = { met: "success", close: "info", behind: "attention", no_data: "outline" };
const DOT: Record<GoalStatus, string> = { met: "bg-success", close: "bg-info", behind: "bg-warning", no_data: "bg-muted" };

const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const periodWord = (p: GoalPeriod) => (p === "week" ? "this week" : "this month");

/** Six small squares, oldest first: how each past week went against the goal. */
function Trend({ g }: { g: GoalProgress }) {
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`Last ${g.weeks.length} weeks: ${g.weeks.map((w) => `${shortDate(w.from)} ${formatGoalValue(g.metric, w.actual)}, ${GOAL_STATUS_LABEL[w.status].toLowerCase()}`).join("; ")}`}>
      {g.weeks.map((w) => (
        <span key={w.from} title={`Week of ${shortDate(w.from)}: ${formatGoalValue(g.metric, w.actual)}`} className={cn("size-2.5 rounded-[2px]", DOT[w.status])} />
      ))}
    </span>
  );
}

export function GoalRow({ g, onEdit, onDelete }: { g: GoalProgress; onEdit?: () => void; onDelete?: () => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-stack gap-y-1 py-2 text-sm">
      <span className="min-w-0">
        <span className="font-medium">{GOAL_METRIC_LABEL[g.metric]}</span>
        <span className="text-muted-foreground"> · {g.divisionName}</span>
        <span className="text-muted-foreground block text-xs tabular-nums">
          {formatGoalValue(g.metric, g.actual)} {periodWord(g.period)}, goal {g.metric === "fill_rate" ? "at least" : "at most"} {formatGoalValue(g.metric, g.target)}
        </span>
      </span>
      <span className="flex items-center gap-stack">
        <Trend g={g} />
        <Badge variant={GOAL_TONE[g.status]}>{GOAL_STATUS_LABEL[g.status]}</Badge>
        {g.canEdit && onEdit && (
          <Button size="icon-sm" variant="ghost" onClick={onEdit} aria-label={`Change the ${GOAL_METRIC_LABEL[g.metric].toLowerCase()} goal for ${g.divisionName}`}>
            <Pencil />
          </Button>
        )}
        {g.canEdit && onDelete && (
          <Button size="icon-sm" variant="ghost" onClick={onDelete} aria-label={`Remove the ${GOAL_METRIC_LABEL[g.metric].toLowerCase()} goal for ${g.divisionName}`}>
            <Trash2 />
          </Button>
        )}
      </span>
    </li>
  );
}

/** The goals list, read-only (Today, Metrics, the pack). */
export function GoalsList({ goals, label = "Division goals" }: { goals: GoalProgress[]; label?: string }) {
  return (
    <ul className="divide-y" aria-label={label}>
      {goals.map((g) => (
        <GoalRow key={g.id} g={g} />
      ))}
    </ul>
  );
}

type Draft = { divisionId: string; metric: GoalMetric; target: string; period: GoalPeriod };

function GoalDialog({ initial, divisions, onClose }: { initial: Draft; divisions: { id: string; name: string }[]; onClose: () => void }) {
  const [v, setV] = useState(initial);
  const { setGoal } = useLeadershipActions();
  const share = v.metric === "fill_rate";
  const n = Number(v.target);
  const bad = !v.target.trim() || !Number.isFinite(n) || n < 0 || (share && n > 100);
  const save = () => {
    if (bad) return;
    setGoal.mutate({ divisionId: v.divisionId, metric: v.metric, period: v.period, target: share ? n / 100 : n }, { onSuccess: onClose });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-md" aria-labelledby="goal-title">
      <DialogHeader>
        <DialogTitle id="goal-title">Division goal</DialogTitle>
        <DialogDescription>Progress shows on Today, Metrics and in the weekly check-in pack.</DialogDescription>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <DialogBody>
          <Field label="Division">
            <NativeSelect value={v.divisionId} onChange={(e) => setV({ ...v, divisionId: e.target.value })}>
              {divisions.map((d) => (
                <NativeSelectOption key={d.id} value={d.id}>
                  {d.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Measure">
            <NativeSelect value={v.metric} onChange={(e) => setV({ ...v, metric: e.target.value as GoalMetric, target: "" })}>
              {GOAL_METRICS.map((m) => (
                <NativeSelectOption key={m} value={m}>
                  {GOAL_METRIC_LABEL[m]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field
            label={share ? "Target (%)" : v.metric === "time_to_fill" ? "Target (hours)" : "Target (most per period)"}
            hint={share ? "At least this share of shifts covered." : v.metric === "time_to_fill" ? "Median hours from a shift opening to being filled, at most." : "At most this many."}
            error={v.target && bad ? (share ? "Enter a percent from 0 to 100." : "Enter a number, 0 or more.") : undefined}
          >
            <Input inputMode="decimal" value={v.target} onChange={(e) => setV({ ...v, target: e.target.value })} />
          </Field>
          <Field label="Period">
            <NativeSelect value={v.period} onChange={(e) => setV({ ...v, period: e.target.value as GoalPeriod })}>
              <NativeSelectOption value="week">Each week</NativeSelectOption>
              <NativeSelectOption value="month">Each month</NativeSelectOption>
            </NativeSelect>
          </Field>
          {setGoal.error && <p className="text-destructive text-sm">{leadershipError(setGoal.error)}</p>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={bad} loading={setGoal.isPending}>
            Save goal
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** Leadership > Goals: every goal in the Divisions I see, with add, change and remove. */
export function GoalsTab({ divisions, canAdd }: { divisions: { id: string; name: string }[]; canAdd: boolean }) {
  const q = useGoals();
  const { deleteGoal } = useLeadershipActions();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<Draft | null>(null);
  const goals = q.data ?? [];
  const add = () => setEditing({ divisionId: divisions[0]?.id ?? "", metric: "fill_rate", target: "95", period: "week" });
  return (
    <div className="space-y-stack">
      <div className="flex flex-wrap items-center justify-between gap-stack">
        <p className="text-muted-foreground max-w-[70ch] text-sm">
          Set a target per division on fill rate, time to fill, late time card corrections or call-outs. Each square is one past week: green on track, blue close, amber behind.
        </p>
        {canAdd && divisions.length > 0 && (
          <Button onClick={add}>
            <Plus /> Add goal
          </Button>
        )}
      </div>
      {q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : q.isPending ? (
        <Skeleton className="h-24" />
      ) : !goals.length ? (
        <EmptyState icon={Target} title="No goals yet" size="compact">
          Pick a division and a number to aim for. Progress shows here, on Today, on Metrics and in the weekly check-in pack.
        </EmptyState>
      ) : (
        <ul className="bg-card divide-y rounded-card border px-4" aria-label="Division goals">
          {goals.map((g) => (
            <GoalRow
              key={g.id}
              g={g}
              onEdit={() => setEditing({ divisionId: g.divisionId, metric: g.metric, period: g.period, target: String(g.metric === "fill_rate" ? Math.round(g.target * 100) : g.target) })}
              onDelete={async () => {
                if (await confirm({ title: "Remove this goal?", description: `${GOAL_METRIC_LABEL[g.metric]} for ${g.divisionName}. Its progress stops showing.`, confirmLabel: "Remove", destructive: true })) deleteGoal.mutate(g.id);
              }}
            />
          ))}
        </ul>
      )}
      {editing && <GoalDialog initial={editing} divisions={divisions} onClose={() => setEditing(null)} />}
    </div>
  );
}
