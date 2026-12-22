/**
 * The page an email sign-in link opens (docs/adr/0051): /sign-in/link#token. The token sits after
 * the #, so it never reaches a server log, and the person presses Sign in, so a mail scanner that
 * opens links can't use it up.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle } from "lucide-react";
import { AddressMark } from "@/features/company/company";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, post } from "@/lib/api";
import { useDocumentTitle } from "@/lib/use-document-title";

export function SignInLinkPage() {
  useDocumentTitle("Sign in");
  const qc = useQueryClient();
  const [token] = useState(() => decodeURIComponent(window.location.hash.slice(1)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(token.length < 20 ? "This sign-in link is incomplete. Open it again from your email." : null);
  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await post("/auth/email-link/redeem", { token });
      history.replaceState(null, "", "/provider");
      await qc.invalidateQueries({ queryKey: ["me"] });
      window.location.replace("/provider");
    } catch (e) {
      const b = e instanceof ApiError ? (e.body as { message?: string } | null) : null;
      setError(b?.message ?? "Couldn't sign in. Try again.");
      setBusy(false);
    }
  };
  return (
    <main className="flex min-h-svh flex-col items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <AddressMark className="flex justify-center text-5xl" />
        <div className="bg-card mt-8 space-y-4 rounded-sheet border p-6">
          <h1 className="text-base font-semibold">Sign in to Roster</h1>
          {error ? (
            <div role="alert" className="text-destructive flex gap-stack text-sm">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p>{error}</p>
            </div>
          ) : (
            <p className="text-sm">Press the button to finish signing in on this device.</p>
          )}
          {token.length >= 20 && !error?.includes("expired") && (
            <Button size="lg" className="w-full" loading={busy} onClick={() => void signIn()}>
              Sign in
            </Button>
          )}
          <a className="text-link block text-sm" href="/login">
            Get a new sign-in link
          </a>
        </div>
      </div>
    </main>
  );
}

/** "Provider or clinic team?" on the sign-in page: email me a link. */
export function EmailLinkForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post("/auth/email-link", { email });
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? "Too many tries. Wait a few minutes, then try again." : "Couldn't send the link. Check the email and try again.");
    } finally {
      setBusy(false);
    }
  };
  if (sent) {
    return (
      <p role="status" className="bg-muted rounded-control p-3 text-sm">
        If <span className="font-medium break-all">{email}</span> has a provider portal login, a sign-in link is on its way. It works once, for 30 minutes.
      </p>
    );
  }
  return (
    <form onSubmit={send} className="space-y-2" aria-labelledby="email-link-title">
      <h2 id="email-link-title" className="text-sm font-semibold">
        Provider or clinic team?
      </h2>
      <p className="text-muted-foreground text-xs">We'll email you a sign-in link. No password needed.</p>
      <label htmlFor="email-link" className="sr-only">
        Work email
      </label>
      <Input id="email-link" type="email" required autoComplete="email" placeholder="Work email" value={email} onChange={(e) => setEmail(e.target.value)} />
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      <Button type="submit" variant="secondary" className="w-full" loading={busy} disabled={!email}>
        Email me a sign-in link
      </Button>
    </form>
  );
}
