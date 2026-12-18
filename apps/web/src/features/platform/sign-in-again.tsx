/**
 * Sign in again without losing work (PUB5). When the session ends mid-visit (it expired, or the
 * API answered 401), the page stays as it is and this dialog asks for sign-in in a separate
 * window. Once signed in, the dialog closes and every list refreshes; a half-filled form is
 * still there. "Go to the sign-in page" is the fallback, and comes back to this page after.
 */
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LogIn } from "lucide-react";
import type { Me } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { API_URL, get } from "@/lib/api";
import { rememberReturnTo, resetSigningOut, SESSION_ENDED_EVENT } from "@/lib/session";

export function SignInAgain({ expired }: { expired: boolean }) {
  const qc = useQueryClient();
  const [waiting, setWaiting] = useState(false);
  const popup = useRef<Window | null>(null);

  // A 401 from any request: ask the app to check who is signed in. If nobody is, App passes
  // expired (this page had a person) or shows the sign-in page (it never did).
  useEffect(() => {
    const onEnded = () => void qc.invalidateQueries({ queryKey: ["me"] });
    window.addEventListener(SESSION_ENDED_EVENT, onEnded);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, onEnded);
  }, [qc]);

  const open = expired;

  // While the sign-in window is open, check every 2 seconds whether it worked.
  useEffect(() => {
    if (!open || !waiting) return;
    const t = setInterval(() => {
      get<Me>("/api/me")
        .then((me) => {
          if (!me) return;
          clearInterval(t);
          popup.current?.close();
          resetSigningOut();
          setWaiting(false);
          void qc.invalidateQueries();
        })
        .catch(() => undefined);
    }, 2000);
    return () => clearInterval(t);
  }, [open, waiting, qc]);

  const signIn = () => {
    popup.current = window.open(`${API_URL}/auth/google/login`, "roster-sign-in", "popup,width=480,height=640");
    setWaiting(true);
  };
  const toPage = () => {
    rememberReturnTo();
    window.location.assign("/login");
  };

  return (
    <Dialog open={open} onOpenChange={() => undefined} dirty={false} role="alertdialog" aria-labelledby="again-title" className="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle id="again-title">Sign in again to keep going</DialogTitle>
        <DialogDescription>
          Your session ended. Sign in and you'll be right back here, with anything you were typing still on the page.
        </DialogDescription>
      </DialogHeader>
      {waiting && (
        <p role="status" className="text-sm">
          Finish signing in in the window that opened. This closes by itself when you're done.
        </p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={toPage}>
          Go to the sign-in page
        </Button>
        <Button onClick={signIn}>
          <LogIn /> Sign in again
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
