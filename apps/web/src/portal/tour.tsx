/**
 * First-visit tour (POR12): three short screens on picking up, posting and time off, for
 * scribes who sign in once a month. Shown once per device; "Show the tour again" on the Me
 * page brings it back.
 */
import { useEffect, useState } from "react";
import { CalendarX, Megaphone, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import { viewingAs } from "@/lib/api";

const KEY = "roster.portal-tour.v1";
const EVENT = "roster:show-tour";

const STEPS = [
  {
    icon: Megaphone,
    title: "Pick up shifts",
    body: "Open shifts and shifts other scribes posted are under Pick up. Some are yours the moment you tap; others go to your Chief Scribe to approve.",
  },
  {
    icon: Repeat,
    title: "Post a shift you can't work",
    body: "On your schedule, tap Post for pickup. You keep the shift until someone else gets it, so nothing is left uncovered.",
  },
  {
    icon: CalendarX,
    title: "Time off and call-outs",
    body: "Ask under Time off. With 2 months' notice it's approved right away. Sooner than that, your shifts are posted and you find coverage; it's approved once they're all taken.",
  },
];

/** True until this device has seen the tour; the What's new panel waits for it. */
export function tourPending(): boolean {
  try {
    return !localStorage.getItem(KEY);
  } catch {
    return false;
  }
}

/** Opens the tour again (Me page). */
export function showTour(): void {
  window.dispatchEvent(new Event(EVENT));
}

export function PortalTour() {
  const t = useT();
  const [open, setOpen] = useState(() => {
    // Viewing as a scribe (user type switcher) is a preview: their first-visit tour stays closed.
    if (viewingAs()) return false;
    try {
      return !localStorage.getItem(KEY);
    } catch {
      return false;
    }
  });
  const [step, setStep] = useState(0);
  useEffect(() => {
    const show = () => {
      setStep(0);
      setOpen(true);
    };
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  const close = () => {
    setOpen(false);
    try {
      localStorage.setItem(KEY, new Date().toISOString());
    } catch {
      /* storage blocked */
    }
  };
  const s = STEPS[step]!;
  const last = step === STEPS.length - 1;
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())} aria-labelledby="tour-title">
        <DialogHeader>
          <div className="bg-primary/10 text-link mb-1 flex size-10 items-center justify-center rounded-pill">
            <s.icon className="size-5" aria-hidden />
          </div>
          <DialogTitle id="tour-title">{t(s.title)}</DialogTitle>
          <DialogDescription>{t(s.body)}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center gap-inner" aria-label={t("Step {n} of {total}", { n: step + 1, total: STEPS.length })}>
          {STEPS.map((_, i) => (
            <span key={i} className={i === step ? "bg-primary size-2 rounded-pill" : "bg-muted-foreground/30 size-2 rounded-pill"} />
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {t("Skip")}
          </Button>
          <Button onClick={() => (last ? close() : setStep(step + 1))}>{last ? t("Got it") : t("Next")}</Button>
        </DialogFooter>
    </Dialog>
  );
}
