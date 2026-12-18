/**
 * Cards at the top of the portal's schedule: the monthly pulse (POR7, anonymous, one tap) and the
 * exit survey once a Last Day Available is confirmed (POR8). Both docs/adr/0027.
 */
import { useEffect, useState } from "react";
import { HeartHandshake, Smile } from "lucide-react";
import { EXIT_REASON_LABELS, EXIT_REASONS, PULSE_LABELS, PULSE_SCALE, type ExitReason } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { hubError, useHubActions, useMyExitSurvey, useMyPulse } from "./hub-api";

/** PRT5: the check-in asks once a month. "Not now" hides it until next month; an answer thanks, then hides. */
const skipKey = () => `roster.pulse.skip.${new Date().toISOString().slice(0, 7)}`;
function skipped() {
  try {
    return !!localStorage.getItem(skipKey());
  } catch {
    return false;
  }
}

export function PulseCard() {
  const q = useMyPulse();
  const { pulse } = useHubActions();
  const [thanks, setThanks] = useState(false);
  const [gone, setGone] = useState(skipped);
  useEffect(() => {
    if (!thanks) return;
    const t = setTimeout(() => setGone(true), 6000);
    return () => clearTimeout(t);
  }, [thanks]);
  if (gone) return null;
  if (thanks)
    return (
      <Card className="py-0">
        <CardContent role="status" className="px-4 py-3 text-sm">
          Thanks. Your answer is anonymous and only counted with others.
        </CardContent>
      </Card>
    );
  if (!q.data || q.data.answered) return null;
  const skip = () => {
    try {
      localStorage.setItem(skipKey(), "1");
    } catch {
      /* storage blocked */
    }
    setGone(true);
  };
  return (
    <Card className="py-0">
      <CardContent className="space-y-2 px-4 py-3">
        <div className="flex items-center gap-inner text-xs font-semibold">
          <Smile className="text-link size-3.5" aria-hidden /> Monthly check-in
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{q.data.question}</legend>
          <div className="grid grid-cols-5 gap-inner">
            {PULSE_SCALE.map((s) => (
              <Button
                key={s}
                type="button"
                variant="outline"
                className="h-auto flex-col gap-0.5 px-1 py-2"
                disabled={pulse.isPending}
                onClick={() => pulse.mutate(s, { onSuccess: () => setThanks(true) })}
              >
                <span className="text-base font-semibold tabular-nums">{s}</span>
                <span className="text-muted-foreground text-xs leading-tight">{PULSE_LABELS[s]}</span>
              </Button>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-stack">
          <p className="text-muted-foreground text-xs">Anonymous: managers see group totals only, never who answered what.</p>
          <Button type="button" size="sm" variant="ghost" onClick={skip}>
            Not now
          </Button>
        </div>
        {pulse.isError && <p className="text-destructive text-xs">{hubError(pulse.error)}</p>}
      </CardContent>
    </Card>
  );
}

export function ExitSurveyCard() {
  const toast = useToast();
  const q = useMyExitSurvey();
  const { exitSurvey } = useHubActions();
  const [reason, setReason] = useState<ExitReason | "">("");
  const [recommend, setRecommend] = useState<number | null>(null);
  const [change, setChange] = useState("");
  if (!q.data?.due) return null;
  return (
    <Card className="py-0">
      <CardContent className="space-y-3 px-4 py-3">
        <div>
          <div className="flex items-center gap-inner text-xs font-semibold">
            <HeartHandshake className="text-link size-3.5" aria-hidden /> Before you go
          </div>
          <p className="text-sm">Three quick questions about your time here. Leadership reads the answers to make the job better.</p>
        </div>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reason || !recommend) return;
            exitSurvey.mutate({ declined: false, reason, recommend, change: change.trim() || null }, { onSuccess: () => toast("Thank you. Good luck with what's next!") });
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="exit-reason">1. What's the main reason you're leaving?</Label>
            <NativeSelect id="exit-reason" className="w-full" value={reason} onChange={(e) => setReason(e.target.value as ExitReason)}>
              <option value="">Choose a reason</option>
              {EXIT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {EXIT_REASON_LABELS[r]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">2. Would you recommend working here to a friend?</legend>
            <div className="flex flex-wrap items-center gap-inner">
              <span className="text-muted-foreground text-xs">Not at all</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <Button key={n} type="button" size="sm" variant={recommend === n ? "default" : "outline"} aria-pressed={recommend === n} onClick={() => setRecommend(n)}>
                  {n}
                </Button>
              ))}
              <span className="text-muted-foreground text-xs">Definitely</span>
            </div>
          </fieldset>
          <div className="space-y-1">
            <Label htmlFor="exit-change">3. What one thing should we change? (optional)</Label>
            <NoPatientInfo value={change} />
            <Textarea id="exit-change" rows={3} maxLength={1000} value={change} onChange={(e) => setChange(e.target.value)} />
          </div>
          {exitSurvey.isError && (
            <Alert variant="destructive">
              <AlertDescription>{hubError(exitSurvey.error)}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-stack">
            <Button type="submit" size="sm" disabled={!reason || !recommend} loading={exitSurvey.isPending && !exitSurvey.variables?.declined}>
              Send answers
            </Button>
            <Button type="button" size="sm" variant="ghost" loading={exitSurvey.isPending && !!exitSurvey.variables?.declined} onClick={() => exitSurvey.mutate({ declined: true })}>
              No thanks
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
