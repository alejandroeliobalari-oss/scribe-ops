/**
 * The client portal's welcome (ONB6) and the quarterly
 * satisfaction question (CLI6), docs/adr/0046. Wording of each number lives in
 * CLIENT_METRIC_GUIDE (packages/shared/src/client-tools.ts) so the dashboard and welcome agree.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SATISFACTION_QUESTION, SATISFACTION_SCALE } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { post } from "@/lib/api";
import { cn } from "@/lib/utils";
import { errText } from "@/features/client-reports/api";
import { CT, MINE_KEYS } from "@/features/client-tools/api";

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
      </DialogHeader>
      <DialogBody>
        <label className="flex items-start gap-inner text-sm">
          <Checkbox checked={monthly} onChange={(e) => setMonthly(e.target.checked)} className="mt-0.5" />
          Email me a summary each month
        </label>
      </DialogBody>
      <DialogFooter>
        <Button onClick={() => void finish()} loading={saving}>
          See the dashboard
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
