/**
 * Asks at the right moment, not on first load (PRT18, POR15): after a scribe's first pickup,
 * shift request or time off request, offer notifications ("so you hear the moment your chief
 * decides"), then putting Roster on the phone. One card at a time; each can be dismissed for good.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { BellRing, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { enablePush, pushState } from "@/features/notifications/push";

const DONE = "roster.portal.first-action";
const NO_PUSH = "roster.portal.prompt.push";
const NO_INSTALL = "roster.portal.prompt.install";
const EVENT = "roster:first-action";

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string) => {
  try {
    localStorage.setItem(k, new Date().toISOString());
  } catch {
    /* storage blocked */
  }
};

/** Call after a successful pickup, shift request or time off request. */
export function markFirstAction(): void {
  if (read(DONE)) return;
  write(DONE);
  window.dispatchEvent(new Event(EVENT));
}

const installed = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function NextStepPrompts() {
  const [done, setDone] = useState(() => !!read(DONE));
  const [push, setPush] = useState<"ask" | "skip" | "pending">("pending");
  const [hidden, setHidden] = useState<Record<string, boolean>>({ push: !!read(NO_PUSH), install: !!read(NO_INSTALL) });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const on = () => setDone(true);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    if (!done || hidden.push) return;
    pushState()
      .then((s) => setPush(s === "off" ? "ask" : "skip"))
      .catch(() => setPush("skip"));
  }, [done, hidden.push]);
  if (!done) return null;
  const dismiss = (which: "push" | "install") => {
    write(which === "push" ? NO_PUSH : NO_INSTALL);
    setHidden((h) => ({ ...h, [which]: true }));
  };

  if (!hidden.push && push === "ask")
    return (
      <Prompt icon={BellRing} title="Hear back the moment your chief decides" onDismiss={() => dismiss("push")}>
        <p>Turn on notifications on this device for pickups, time off answers and new open shifts.</p>
        {note && <p className="text-muted-foreground">{note}</p>}
        <Button
          size="sm"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            const s = await enablePush().catch(() => "off" as const);
            setBusy(false);
            if (s === "on") dismiss("push");
            else setNote(s === "denied" ? "Notifications are blocked for Roster in this browser's settings." : "Couldn't turn them on here. You can try again from the bell.");
          }}
        >
          Turn on notifications
        </Button>
      </Prompt>
    );
  if (!hidden.install && push !== "pending" && !installed())
    return (
      <Prompt icon={Smartphone} title="Put Roster on your phone" onDismiss={() => dismiss("install")}>
        <p>One tap from your home screen, and your schedule opens even without signal.</p>
        <Button size="sm" variant="outline" asChild>
          <Link to="/install" onClick={() => dismiss("install")}>
            Show me how
          </Link>
        </Button>
      </Prompt>
    );
  return null;
}

function Prompt({ icon: Icon, title, onDismiss, children }: { icon: typeof BellRing; title: string; onDismiss: () => void; children: React.ReactNode }) {
  return (
    <Card role="region" aria-label={title} className="mb-4 py-0">
      <CardContent className="flex gap-stack px-4 py-3">
        <Icon className="text-brand mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          <p className="font-semibold">{title}</p>
          {children}
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Not now" onClick={onDismiss} className="-mt-1 -mr-2 shrink-0">
          <X />
        </Button>
      </CardContent>
    </Card>
  );
}
