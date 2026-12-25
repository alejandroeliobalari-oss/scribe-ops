/**
 * Sign-in. Says what to do when it fails, and which Google account was tried (PUB1). After an idle
 * sign-out it says why, and sends the person back to the page they were on (PUB2): the idle
 * sign-out saves that page in sessionStorage under RETURN_TO, and `useReturnTo()` in each signed-in
 * shell takes it once.
 */
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { API_URL, ApiError, post } from "@/lib/api";
import { useDocumentTitle } from "@/lib/use-document-title";
import { EmailLinkForm } from "@/features/provider-portal/sign-in-link";
import { CompanyMark, useAddressInfo } from "@/features/company/company";
import { GoogleMark } from "@/components/ui/brand-marks";

const ERRORS: Record<string, string> = {
  not_invited: "This Google account hasn't been invited to Roster.",
  unverified: "Google says this account's email isn't verified. Verify it with Google, then try again.",
  state: "The sign-in took too long and expired. Sign in again.",
  idle: "You were signed out because Roster wasn't used for a while. Sign in to go back to where you were.",
  wrong_domain: "Your company only lets its own work email addresses sign in. Pick your work Google account.",
  suspended: "Your company's Roster is paused. Nothing was deleted. Ask your manager.",
  closed: "Your company's Roster is closed. Ask your manager.",
  support_ended: "Support access to that company has ended. Its manager can turn it on again in Settings.",
  unknown_company: "No company uses this address. Check the link you were sent.",
};

/** sessionStorage key for the page to return to after signing in again (PUB2). */
export const RETURN_TO = "roster.return-to";

/** Once signed in: go back to the page saved before an idle sign-out, once. */
export function useReturnTo(): void {
  const navigate = useNavigate();
  useEffect(() => {
    let to: string | null = null;
    try {
      to = sessionStorage.getItem(RETURN_TO);
      sessionStorage.removeItem(RETURN_TO);
    } catch {
      return;
    }
    // Only paths inside Roster, never another site.
    if (to && to.startsWith("/") && !to.startsWith("//") && !to.startsWith("/login")) navigate(to, { replace: true });
  }, [navigate]);
}

export function LoginPage() {
  useDocumentTitle("Sign in");
  const [params] = useSearchParams();
  const error = params.get("error");
  const tried = params.get("tried");
  const minutes = Number(params.get("minutes")) || null;
  const qc = useQueryClient();
  const [email, setEmail] = useState("admin@scribeamerica.com");
  const [devError, setDevError] = useState<string | null>(null);
  const [devBusy, setDevBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // On a company's own address (docs/adr/0067): its name and logo, and a notice when paused or unknown.
  const address = useAddressInfo().data;
  const company = address?.company ?? null;
  const notice = address?.mode === "unknown" ? "unknown_company" : (address?.status ?? null);
  const shownError = error ?? notice;

  const devLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setDevBusy(true);
    setDevError(null);
    try {
      await post("/auth/dev-login", { email });
      await qc.invalidateQueries({ queryKey: ["me"] });
    } catch (err) {
      setDevError(err instanceof ApiError ? String((err.body as { error?: string })?.error ?? err.status) : "Couldn't reach the API.");
    } finally {
      setDevBusy(false);
    }
  };

  return (
    <main className="flex min-h-svh flex-col items-center justify-center p-6">
      <div className="w-full max-w-sm">
        {/* L1: wordmark and tagline centered together over the card (Workable, Productboard). */}
        <CompanyMark company={company} className="flex justify-center text-5xl" />

        <div className="bg-card mt-8 space-y-4 rounded-sheet border p-6">
          <h1 className="text-lg font-semibold">{company ? `Sign in to ${company.name}` : "Sign in to Roster"}</h1>
          {error === "idle" ? (
            <p role="status" className="bg-muted flex gap-stack rounded-control p-3 text-sm">
              <Clock className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
              {minutes ? `Signed out after ${minutes} minutes idle. Sign in to go back to where you were.` : ERRORS.idle}
            </p>
          ) : (
            shownError && (
              <div role="alert" className="text-destructive flex gap-stack text-sm">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <div className="space-y-1">
                  <p>{ERRORS[shownError] ?? "Sign-in didn't finish. Try again."}</p>
                  {tried && (
                    <p className="text-foreground">
                      You tried <span className="font-medium break-all">{tried}</span>.
                    </p>
                  )}
                </div>
              </div>
            )
          )}
          <Button asChild variant="outline" size="lg" className="w-full">
            <a href={`${API_URL}/auth/google/login`} onClick={() => setLeaving(true)} aria-busy={leaving || undefined}>
              <GoogleMark /> {leaving ? "Opening Google…" : "Continue with Google"}
            </a>
          </Button>
          <p className="text-muted-foreground text-xs">Use the Google account your admin invited.</p>
          <details className="text-sm" open={error === "not_invited" || undefined}>
            <summary className="text-link cursor-pointer">Not working?</summary>
            <ul className="text-muted-foreground mt-2 list-disc space-y-1 pl-5 text-xs">
              <li>Ask your Chief Scribe to invite the email you sign in with{tried ? ` (${tried})` : ""}.</li>
              <li>Signed in to Google with a personal account? Pick your work account when Google asks, or sign out of Google first.</li>
              <li>Still stuck? Your Chief Scribe can check your invite in Roster.</li>
            </ul>
          </details>

          {/* Starting a company happens on the shared address (docs/adr/0072), never on a company's own. */}
          {address?.mode === "root" && (
            <p className="text-sm">
              New to Roster?{" "}
              <a href="/start" className="text-link font-medium underline-offset-4 hover:underline">
                Start Roster for your team
              </a>
            </p>
          )}

          {/* L1: Google is the main way in; the provider email link comes after an "or". */}
          <div className="text-muted-foreground flex items-center gap-stack text-xs" aria-hidden>
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>
          <div>
            <EmailLinkForm />
          </div>

          {import.meta.env.DEV && (
            <form onSubmit={devLogin} className="space-y-2 border-t border-dashed pt-4">
              <Label htmlFor="dev-email">Dev login (local only)</Label>
              <Input id="dev-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              {devError && <p role="alert" className="text-destructive text-xs">{devError}</p>}
              <Button type="submit" variant="secondary" size="sm" className="w-full" loading={devBusy}>
                Sign in as this email
              </Button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
