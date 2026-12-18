/**
 * Feedback (POR6, docs/adr/0027): under the account menu and on Me (PRT2). What the Scribe
 * writes becomes a Task for senior roles, with the page and device attached.
 */
import { useState } from "react";
import { useLocation } from "react-router";
import { MessageSquarePlus } from "lucide-react";
import { FEEDBACK_KIND_LABELS, FEEDBACK_KINDS, type FeedbackInput } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { hubError, useHubActions } from "./hub-api";

function device(): FeedbackInput["device"] {
  return {
    userAgent: navigator.userAgent.slice(0, 400),
    screen: `${window.screen.width}x${window.screen.height}`,
    language: (navigator.language || "").slice(0, 20),
    online: navigator.onLine,
    installed: window.matchMedia?.("(display-mode: standalone)").matches ?? false,
  };
}

/** "Send feedback" as a labelled button (Me > Help). */
export function FeedbackButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <MessageSquarePlus /> Send feedback
      </Button>
      <FeedbackDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

export function FeedbackDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const toast = useToast();
  const location = useLocation();
  const { feedback } = useHubActions();
  const [kind, setKind] = useState<FeedbackInput["kind"]>("idea");
  const [message, setMessage] = useState("");
  const close = () => {
    onOpenChange(false);
    feedback.reset();
  };
  return (
    <>
      <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())} aria-labelledby="feedback-title">
        <DialogHeader>
          <DialogTitle id="feedback-title">Send feedback</DialogTitle>
          <DialogDescription>An idea, a problem or a question about Roster. Your managers get it, with the page you're on.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            feedback.mutate(
              { kind, message: message.trim(), page: (location.pathname + location.search).slice(0, 200) || "/", device: device() },
              {
                onSuccess: () => {
                  toast("Thanks, your feedback was sent");
                  setMessage("");
                  close();
                },
              },
            );
          }}
        >
          <fieldset className="flex flex-wrap gap-inner">
            <legend className="sr-only">Kind of feedback</legend>
            {FEEDBACK_KINDS.map((k) => (
              <Button key={k} type="button" size="sm" variant={kind === k ? "default" : "outline"} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {FEEDBACK_KIND_LABELS[k]}
              </Button>
            ))}
          </fieldset>
          <div className="space-y-1">
            <Label htmlFor="feedback-message">What's on your mind?</Label>
            <NoPatientInfo value={message} />
            <Textarea id="feedback-message" rows={4} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          {feedback.isError && (
            <Alert variant="destructive">
              <AlertDescription>{hubError(feedback.error)}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="submit" disabled={message.trim().length < 3} loading={feedback.isPending}>
              Send
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
