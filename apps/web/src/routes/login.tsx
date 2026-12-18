import { useState } from "react";
import { useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle } from "lucide-react";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { API_URL, ApiError, post } from "@/lib/api";
import { useDocumentTitle } from "@/lib/use-document-title";

const ERRORS: Record<string, string> = {
  not_invited: "This Google account hasn't been invited to Roster. Ask your admin to add you, then sign in again.",
  unverified: "Google says this account's email isn't verified. Verify it with Google, then try again.",
  state: "The sign-in took too long and expired. Sign in again.",
  idle: "You were signed out after a while without activity. Sign in again.",
};

/** Google's "G" mark, per Google's sign-in button guidelines. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 18 18" className="size-4" aria-hidden>
      <path fill="var(--google-blue)" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
      <path fill="var(--google-green)" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.7H.96v2.33A9 9 0 0 0 9 18z" />
      <path fill="var(--google-yellow)" d="M3.96 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.28-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3-2.33z" />
      <path fill="var(--google-red)" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3 2.33C4.67 5.16 6.66 3.58 9 3.58z" />
    </svg>
  );
}

export function LoginPage() {
  useDocumentTitle("Sign in");
  const [params] = useSearchParams();
  const error = params.get("error");
  const qc = useQueryClient();
  const [email, setEmail] = useState("admin@scribeamerica.com");
  const [devError, setDevError] = useState<string | null>(null);
  const [devBusy, setDevBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);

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
        <BrandMark className="block text-center text-5xl" />
        <p className="mt-2 text-center text-sm">Shifts, open shifts and scribes, in one place.</p>

        <div className="bg-card mt-8 space-y-4 rounded-sheet border p-6">
          <h1 className="text-base font-semibold">Sign in</h1>
          {error && (
            <p role="alert" className="text-destructive flex gap-stack text-sm">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {ERRORS[error] ?? "Sign-in didn't finish. Try again."}
            </p>
          )}
          <Button asChild variant="outline" size="lg" className="w-full">
            <a href={`${API_URL}/auth/google/login`} onClick={() => setLeaving(true)} aria-busy={leaving || undefined}>
              <GoogleMark /> {leaving ? "Opening Google…" : "Continue with Google"}
            </a>
          </Button>
          <p className="text-muted-foreground text-xs">Use the Google account your admin invited. Roster never sees your password.</p>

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
