/**
 * Manager tour (FIR2): five short stops for chiefs and managers on their first visit, like the
 * scribes' portal tour. Shown once per person on this device, after What's new is closed;
 * "Take the tour" in the account menu brings it back.
 */
import { useEffect, useState } from "react";
import { BadgeCheck, CalendarDays, LifeBuoy, Search, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, isDialogOpen } from "@/components/ui/dialog";
import { viewingAs } from "@/lib/api";

const STEPS = [
  {
    icon: CalendarDays,
    title: "The Calendar is the schedule",
    body: "Every shift by week, day or timeline. Tap a day to add a shift, tap a shift to assign or change it. Drafts stay hidden from scribes until you publish.",
  },
  {
    icon: LifeBuoy,
    title: "Coverage finds the gaps",
    body: "Open shifts and call-outs in the next two weeks, with who could take each one. Start here each morning.",
  },
  {
    icon: BadgeCheck,
    title: "Approvals in one place",
    body: "Pickups, swaps, time off, time card corrections and call-outs all wait under Approvals. Swipe right to approve on a phone.",
  },
  {
    icon: Search,
    title: "Search, go or ask",
    body: "Press Ctrl K (or the search icon) to find a scribe, jump to a page, add a task or ask Roster a question like “who works tomorrow at Northside?”.",
  },
  {
    icon: Settings,
    title: "Make it yours",
    body: "Your name at the bottom of the menu holds the theme, row spacing, start page, notifications and the tabs on your phone. Settings holds the rules for everyone.",
  },
];

const key = (userId: string) => `roster.admin-tour.v1:${userId}`;

export function AdminTour({ userId, forceOpen, onClose }: { userId: string; forceOpen: boolean; onClose: () => void }) {
  const [auto, setAuto] = useState(false);
  const [step, setStep] = useState(0);

  // First visit: wait until nothing else is on screen (What's new, another dialog).
  useEffect(() => {
    // Automated test browsers skip the automatic tour so it doesn't cover the page mid-test.
    // Nor does it open while viewing as someone else (user type switcher).
    if (navigator.webdriver || viewingAs()) return;
    try {
      if (localStorage.getItem(key(userId))) return;
    } catch {
      return;
    }
    const t = setInterval(() => {
      if (document.getElementById("whats-new-title") || isDialogOpen()) return;
      clearInterval(t);
      setAuto(true);
    }, 1500);
    return () => clearInterval(t);
  }, [userId]);

  useEffect(() => {
    if (forceOpen) setStep(0);
  }, [forceOpen]);

  const open = auto || forceOpen;
  const close = () => {
    try {
      localStorage.setItem(key(userId), "1");
    } catch {
      // Shown again next time; harmless.
    }
    setAuto(false);
    setStep(0);
    onClose();
  };
  const s = STEPS[step]!;
  const last = step === STEPS.length - 1;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} dirty={false} aria-labelledby="tour-title" className="sm:max-w-md">
      <DialogHeader>
        <span className="bg-brand/10 text-brand mb-1 inline-flex size-10 items-center justify-center rounded-pill">
          <s.icon className="size-5" aria-hidden />
        </span>
        <DialogTitle id="tour-title">{s.title}</DialogTitle>
        <DialogDescription>{s.body}</DialogDescription>
      </DialogHeader>
      <p className="text-muted-foreground text-xs" aria-live="polite">
        {step + 1} of {STEPS.length}
      </p>
      <DialogFooter>
        {step === 0 ? (
          <Button variant="ghost" onClick={close}>
            Skip the tour
          </Button>
        ) : (
          <Button variant="outline" onClick={() => setStep(step - 1)}>
            Back
          </Button>
        )}
        <Button onClick={() => (last ? close() : setStep(step + 1))}>{last ? "Done" : "Next"}</Button>
      </DialogFooter>
    </Dialog>
  );
}
