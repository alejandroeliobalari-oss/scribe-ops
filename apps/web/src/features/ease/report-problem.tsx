/**
 * Report a problem from any page (EVE5, docs/adr/0043, 0055). Opened from the account menu or the
 * command bar. Sends a bug or idea with the page, the device and, if ticked, a screenshot of the
 * page taken in the browser (html-to-image, loaded only when needed). The API sends the text to
 * the public feedback board (docs/adr/0055), where it is posted once Ale reviews it. The reporter's
 * name is never sent, and the screenshot stays in Roster for managers only.
 */
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { Camera, X } from "lucide-react";
import { PROBLEM_KIND_LABEL, PROBLEM_SCREENSHOT_MAX, type ProblemReportResult } from "@scribe-ops/shared";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { ApiError, post } from "@/lib/api";
import { patientInfoMessage } from "@/lib/patient-info";

/** "Android phone, 390×844, Chrome 131" from what the browser says about itself. */
export function describeDevice(ua: string, w: number, h: number): string {
  const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iOS" : /Mac OS X/i.test(ua) ? "Mac" : /Windows/i.test(ua) ? "Windows" : /Linux/i.test(ua) ? "Linux" : "Unknown system";
  const kind = w < 768 ? "phone" : w < 1024 ? "tablet" : "computer";
  const browser = ua.match(/(Edg|SamsungBrowser|Firefox|Chrome|CriOS|Version)\/(\d+)/);
  const name = browser ? ({ Edg: "Edge", SamsungBrowser: "Samsung Internet", Firefox: "Firefox", Chrome: "Chrome", CriOS: "Chrome", Version: "Safari" } as Record<string, string>)[browser[1]!] : "browser";
  const installed = typeof window !== "undefined" && window.matchMedia?.("(display-mode: standalone)").matches ? ", installed app" : "";
  return `${os} ${kind}, ${w}×${h}, ${name}${browser ? ` ${browser[2]}` : ""}${installed}`;
}

/** A JPEG of the page behind the dialog, small enough to send; null when the browser can't. */
async function capturePage(): Promise<string | null> {
  try {
    const { toJpeg } = await import("html-to-image");
    const root = document.getElementById("main") ?? document.body;
    const skip = (n: HTMLElement) => n.tagName === "DIALOG" || n.getAttribute?.("role") === "dialog" || n.dataset?.screenshot === "skip";
    for (const [quality, ratio] of [[0.7, 1], [0.5, 0.75], [0.4, 0.5]] as const) {
      const url = await toJpeg(root, { quality, pixelRatio: ratio, backgroundColor: getComputedStyle(document.body).backgroundColor, filter: (n) => !(n instanceof HTMLElement && skip(n)), cacheBust: true });
      if (url.length <= PROBLEM_SCREENSHOT_MAX) return url;
    }
    return null;
  } catch {
    return null;
  }
}

export function ReportProblemDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const location = useLocation();
  const toast = useToast();
  const [kind, setKind] = useState<"bug" | "idea">("bug");
  const [text, setText] = useState("");
  const [withShot, setWithShot] = useState(false);
  const [shot, setShot] = useState<string | null>(null);
  const [taking, setTaking] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
  }, [open]);

  useEffect(() => {
    if (!open || !withShot || shot) return;
    let live = true;
    setTaking(true);
    void capturePage().then((url) => {
      if (!live) return;
      setTaking(false);
      if (url) setShot(url);
      else {
        setWithShot(false);
        toast("Roster couldn't take a screenshot of this page. Send it without one.", "error");
      }
    });
    return () => {
      live = false;
    };
  }, [open, withShot, shot, toast]);

  const reset = () => {
    setText("");
    setShot(null);
    setWithShot(false);
    setKind("bug");
  };

  const send = async () => {
    if (text.trim().length < 3) {
      setError("Say what happened or what you'd like.");
      return;
    }
    setSending(true);
    setError(null);
    try {
      await post<ProblemReportResult>("/api/problem-reports", {
        kind,
        text: text.trim(),
        page: location.pathname + location.search,
        device: describeDevice(navigator.userAgent, window.innerWidth, window.innerHeight),
        screenshot: withShot ? shot : null,
      });
      onOpenChange(false);
      reset();
      toast("Sent. It'll appear on the feedback board once it's reviewed.");
    } catch (e) {
      const body = e instanceof ApiError ? (e.body as { message?: string } | null) : null;
      setError(patientInfoMessage(e) ?? body?.message ?? "That didn't work. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby="report-title" className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle id="report-title">Report a problem or idea</DialogTitle>
        <DialogDescription>It's posted on a public feedback board once it's reviewed, without your name. The page and your device are sent too, but only the reviewer sees them.</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="grid gap-inner">
          <span id="report-kind" className="text-sm font-medium">
            What is it?
          </span>
          <ToggleGroup aria-labelledby="report-kind">
            {(["bug", "idea"] as const).map((k) => (
              <ToggleGroupItem key={k} pressed={kind === k} onClick={() => setKind(k)}>
                {PROBLEM_KIND_LABEL[k]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <NoPatientInfo value={text} />
        <Field label={kind === "bug" ? "What happened?" : "What would you like?"} hint="Anyone can read the board, so leave out names of scribes, providers, sites and patients." error={error ?? undefined}>
          <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === "bug" ? "The site names are cut off on my phone…" : "It would help if…"} />
        </Field>
        <label className="flex items-start gap-stack text-sm">
          <Checkbox checked={withShot} onChange={(e) => setWithShot(e.target.checked)} className="mt-0.5" />
          <span>
            Include a screenshot of this page
            <span className="text-muted-foreground block text-xs">Kept in Roster for managers only. It's never sent to the board.</span>
          </span>
        </label>
        {withShot && (
          <div className="bg-muted/50 flex items-center gap-stack rounded-card border p-2 text-sm">
            {taking ? (
              <>
                <Camera className="text-muted-foreground size-4 animate-pulse" aria-hidden />
                <span role="status">Taking the screenshot…</span>
              </>
            ) : shot ? (
              <>
                <img src={shot} alt="Screenshot of this page" className="h-20 w-auto rounded-control border object-cover object-top" />
                <Button variant="ghost" size="sm" onClick={() => (setShot(null), setWithShot(false))}>
                  <X aria-hidden /> Remove
                </Button>
              </>
            ) : null}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button onClick={send} disabled={sending || taking}>
          {sending ? "Sending…" : "Send"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
