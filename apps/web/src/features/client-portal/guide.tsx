/**
 * The client portal's welcome (ONB6), "What does this mean?" for each number, and the quarterly
 * satisfaction question (CLI6), docs/adr/0046. Wording of each number lives in
 * CLIENT_METRIC_GUIDE (packages/shared/src/client-tools.ts) so the dashboard and welcome agree.
 */
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CLIENT_METRICS, CLIENT_METRIC_GUIDE, SATISFACTION_QUESTION, SATISFACTION_SCALE, type ClientMetric } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { post } from "@/lib/api";
import { cn } from "@/lib/utils";
import { errText } from "@/features/client-reports/api";
import { CT, MINE_KEYS } from "@/features/client-tools/api";

/** Every number on the dashboard in plain words. `focus` highlights one and scrolls to it. */
export function MetricGuideList({ focus }: { focus?: ClientMetric | null }) {
  const ref = useRef<HTMLDListElement>(null);
  useEffect(() => {
    if (focus) ref.current?.querySelector(`[data-metric="${focus}"]`)?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  return (
    <dl ref={ref} className="space-y-3 text-sm">
      {CLIENT_METRICS.map((m) => {
        const g = CLIENT_METRIC_GUIDE[m];
        return (
          <div key={m} data-metric={m} className={cn("rounded-card border p-3", focus === m && "border-primary bg-primary/5")}>
            <dt className="font-semibold">{g.label}</dt>
            <dd className="mt-0.5">{g.meaning}</dd>
            <dd className="text-muted-foreground mt-1 text-xs">How it's worked out: {g.how}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/** "What does this mean?" under a number: the guide, opened at that number. */
export function MetricHelp({ metric }: { metric: ClientMetric }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="text-link text-xs font-medium underline-offset-2 hover:underline print:hidden" onClick={() => setOpen(true)} aria-label={`What does this mean? ${CLIENT_METRIC_GUIDE[metric].label}`}>
        What does this mean?
      </button>
      <Dialog open={open} onOpenChange={setOpen} dirty={false} aria-labelledby="metric-guide-title" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle id="metric-guide-title">What the numbers mean</DialogTitle>
          <DialogDescription>Every number comes from our own schedule and clock-ins. We never show scribe names, pay or personal details here.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <MetricGuideList focus={open ? metric : null} />
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setOpen(false)}>Close</Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

/** ONB6: shown once, on a client login's first visit. */
export function WelcomeDialog({ clientName, onDone }: { clientName: string; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [monthly, setMonthly] = useState(true);
  const [saving, setSaving] = useState(false);
  const finish = async () => {
    setSaving(true);
    try {
      await post(`${CT}/mine/welcome`, { monthlyEmail: monthly });
      MINE_KEYS.forEach((k) => qc.invalidateQueries({ queryKey: k }));
      onDone();
    } catch (e) {
      toast(errText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && void finish()} dirty={false} aria-labelledby="welcome-title" className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle id="welcome-title">Welcome to Roster</DialogTitle>
        <DialogDescription>Here you can see the scribe support {clientName} gets, what's coming up, and ask us for anything. This is what each number means.</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <MetricGuideList />
        <label className="flex items-start gap-inner rounded-card border p-3 text-sm">
          <Checkbox checked={monthly} onChange={(e) => setMonthly(e.target.checked)} className="mt-0.5" />
          <span>
            <span className="font-medium">Email me a summary each month</span>
            <span className="text-muted-foreground block">On the 2nd, the month's numbers and highlights from your account manager. Turn it off any time.</span>
          </span>
        </label>
      </DialogBody>
      <DialogFooter>
        <Button onClick={() => void finish()} loading={saving}>
          Show me the dashboard
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** CLI6: one question, once a quarter. "Not now" counts as an answer for this quarter. */
export function SatisfactionDialog({ quarter, onDone }: { quarter: string; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [score, setScore] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const send = async (s: number | null) => {
    setSaving(true);
    try {
      await post(`${CT}/mine/satisfaction`, { score: s, comment: s === null ? null : comment || null });
      MINE_KEYS.forEach((k) => qc.invalidateQueries({ queryKey: k }));
      if (s !== null) toast("Thank you. Your account manager will see it.");
      onDone();
    } catch (e) {
      toast(errText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && void send(null)} dirty={false} aria-labelledby="satisfaction-title" className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle id="satisfaction-title">{SATISFACTION_QUESTION}</DialogTitle>
        <DialogDescription>One quick question, once a quarter ({quarter.replace("-", " ")}).</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <div role="radiogroup" aria-label="Your rating, 1 to 5" className="grid grid-cols-5 gap-inner">
          {([1, 2, 3, 4, 5] as const).map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={score === n}
              aria-label={`${n}: ${SATISFACTION_SCALE[n]}`}
              onClick={() => setScore(n)}
              className={cn("flex min-h-11 flex-col items-center justify-center rounded-control border text-lg font-semibold tabular-nums", score === n ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}
            >
              {n}
            </button>
          ))}
        </div>
        <div className="text-muted-foreground flex justify-between text-xs" aria-hidden>
          <span>{SATISFACTION_SCALE[1]}</span>
          <span>{SATISFACTION_SCALE[5]}</span>
        </div>
        <Field label="Anything you'd like us to know?" optional>
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={1000} />
        </Field>
        <NoPatientInfo value={comment} />
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={() => void send(null)} disabled={saving}>
          Not now
        </Button>
        <Button onClick={() => score && void send(score)} disabled={!score} loading={saving}>
          Send
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
