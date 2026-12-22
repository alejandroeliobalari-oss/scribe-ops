/**
 * Start Roster for your team (multi-company M4, docs/adr/0072): sign in with Google, then the
 * company's name, address and time zone. Makes the company and opens its Today page, where the
 * setup checklist waits. Open to anyone with a verified Google email that isn't in a company yet.
 *
 * References (2026-12-22): Slack's "Set up your space" and Tines' and Plane's create-workspace
 * forms (Mobbin, Refero): one short card, the address fills in from the name and shows the full
 * address beside the field, with whether it's free under it. React Bits Pro checked: onboarding-7
 * (a workspace form) is the same card of labelled fields, which the kit's Field, Input and
 * Combobox already draw in Pro's style, so nothing new was needed.
 */
import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, CheckCircle2 } from "lucide-react";
import { SLUG_MAX, SLUG_PROBLEM_TEXT, slugFromName, slugProblem, type AddressCheck, type SignUpState } from "@scribe-ops/shared";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Field, focusFirstError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { API_URL, ApiError, get, post } from "@/lib/api";
import { clearPersistedCache } from "@/lib/query-persist";
import { useDocumentTitle } from "@/lib/use-document-title";
import { zoneOptions } from "@/features/company/zone-options";
import { GoogleMark } from "@/routes/login";

const ERRORS: Record<string, string> = {
  state: "The sign-in took too long. Continue with Google again.",
  unverified: "Google says this account's email isn't verified. Verify it with Google, then try again.",
};

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";

/** The value once it has stopped changing for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

const reasonOf = (e: unknown) => (e instanceof ApiError ? (e.body as { error?: string; field?: string; message?: string } | null) : null);

export function StartPage() {
  useDocumentTitle("Start Roster for your team");
  const state = useQuery({ queryKey: ["sign-up", "state"], queryFn: () => get<SignUpState>("/auth/signup"), staleTime: 0, retry: 1 });
  const goTo = state.data?.goTo;
  useEffect(() => {
    if (goTo) window.location.replace(goTo + window.location.search);
  }, [goTo]);

  return (
    <main className="flex min-h-svh flex-col items-center justify-center p-6">
      <div className="w-full max-w-md">
        <BrandMark className="flex justify-center text-5xl" />
        <div className="bg-card mt-8 space-y-4 rounded-sheet border p-6">
          {state.isPending || goTo ? (
            <div role="status" aria-label="Loading" className="space-y-stack">
              <Skeleton className="h-6 w-56" />
              <Skeleton className="h-10" />
            </div>
          ) : state.isError ? (
            <>
              <h1 className="text-lg font-semibold">Start Roster for your team</h1>
              <p role="alert" className="text-sm">
                Can't reach Roster right now. Check your connection, then try again.
              </p>
              <Button variant="outline" className="w-full" onClick={() => state.refetch()}>
                Try again
              </Button>
            </>
          ) : state.data.who && state.data.inCompany ? (
            <InCompany email={state.data.who.email} onSignedOut={() => state.refetch()} />
          ) : state.data.who ? (
            <CompanyForm who={state.data.who} domain={state.data.domain} onSignedOut={() => state.refetch()} />
          ) : (
            <SignInStep onDone={() => state.refetch()} />
          )}
        </div>
        <p className="text-muted-foreground mt-4 text-center text-sm">
          Already use Roster?{" "}
          <a href="/login" className="text-link font-medium underline-offset-4 hover:underline">
            Sign in
          </a>
        </p>
      </div>
    </main>
  );
}

function SignInStep({ onDone }: { onDone: () => void }) {
  const error = new URLSearchParams(window.location.search).get("error");
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      <div className="space-y-1">
        <h1 className="text-lg font-semibold">Start Roster for your team</h1>
        <p className="text-muted-foreground text-sm">Schedule your people, fill open shifts and keep credentials up to date, in one place for your company.</p>
      </div>
      {error && (
        <div role="alert" className="text-destructive flex gap-stack text-sm">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>{ERRORS[error] ?? "Sign-in didn't finish. Try again."}</p>
        </div>
      )}
      <Button asChild size="lg" variant="outline" className="w-full">
        <a href={`${API_URL}/auth/google/login?for=start`} onClick={() => setLeaving(true)} aria-busy={leaving || undefined}>
          <GoogleMark /> {leaving ? "Opening Google…" : "Continue with Google"}
        </a>
      </Button>
      <p className="text-muted-foreground text-xs">Use your work Google account. Next you'll name your company and choose its address.</p>
      {import.meta.env.DEV && <DevSignIn onDone={onDone} />}
    </>
  );
}

/** Local only: stands in for Google, like the sign-in page's dev login. */
function DevSignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState("owner@newco.example");
  return (
    <form
      className="space-y-2 border-t border-dashed pt-4"
      onSubmit={async (e) => {
        e.preventDefault();
        await post("/auth/signup/dev", { email });
        onDone();
      }}
    >
      <Field label="Dev sign-up (local only)">
        <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Button type="submit" variant="secondary" size="sm" className="w-full">
        Continue as this email
      </Button>
    </form>
  );
}

const forget = () => post("/auth/signup/cancel").catch(() => undefined);

/** An email belongs to one company, so this one can't start another. */
function InCompany({ email, onSignedOut }: { email: string; onSignedOut: () => void }) {
  return (
    <>
      <div className="space-y-1">
        <h1 className="text-lg font-semibold">You're already on Roster</h1>
        <p className="text-muted-foreground text-sm">
          <span className="text-foreground font-medium [overflow-wrap:anywhere]">{email}</span> belongs to a company here, and an email can be in only one. Sign in to it, or start a new company with another Google account.
        </p>
      </div>
      <Button asChild size="lg" className="w-full">
        <a href="/login">Sign in</a>
      </Button>
      <Button variant="outline" size="lg" className="w-full" onClick={() => forget().then(onSignedOut)}>
        Use another account
      </Button>
    </>
  );
}

type FieldName = "name" | "slug" | "timezone";

function CompanyForm({ who, domain, onSignedOut }: { who: NonNullable<SignUpState["who"]>; domain: string | null; onSignedOut: () => void }) {
  const qc = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState("");
  // Follows the name until the person types an address of their own.
  const [ownSlug, setOwnSlug] = useState<string | null>(null);
  const slug = ownSlug ?? (name.trim() ? slugFromName(name) : "");
  const [timezone, setTimezone] = useState(browserZone);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clear = (f: FieldName) => setErrors((e) => ({ ...e, [f]: undefined }));

  // Checked as it's typed, so nobody hears about it at the end.
  const settledSlug = useSettled(slug, 350);
  const shape = slug ? slugProblem(slug) : null;
  const slugCheck = useQuery({
    queryKey: ["sign-up", "address", settledSlug],
    queryFn: () => get<AddressCheck>(`/auth/signup/address?slug=${encodeURIComponent(settledSlug)}`),
    enabled: !!settledSlug && !slugProblem(settledSlug),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const slugFresh = settledSlug === slug && !slugCheck.isPlaceholderData ? slugCheck.data : undefined;
  const expired = slugCheck.error instanceof ApiError && slugCheck.error.status === 401;
  useEffect(() => {
    if (expired) onSignedOut();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expired]);

  const slugError = errors.slug ?? (shape ? SLUG_PROBLEM_TEXT[shape] : slugFresh && !slugFresh.ok ? slugFresh.message : undefined);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const missing: Partial<Record<FieldName, string>> = {
      name: name.trim() ? undefined : "Enter your company's name.",
      slug: slug ? slugError : "Choose an address.",
      timezone: timezone ? undefined : "Choose a time zone.",
    };
    setErrors(missing);
    setFailed(null);
    if (Object.values(missing).some(Boolean)) return focusFirstError(form.current);
    setBusy(true);
    try {
      const { to } = await post<{ to: string }>("/auth/signup", { name: name.trim(), slug, timezone });
      // Someone may have been signed in to another company in this browser: keep none of it.
      qc.clear();
      clearPersistedCache();
      window.location.assign(to);
    } catch (err) {
      setBusy(false);
      const r = reasonOf(err);
      if (r?.error === "expired" || r?.error === "in_company") return onSignedOut();
      if (r?.field && r.message) {
        setErrors({ [r.field]: r.message });
        return focusFirstError(form.current);
      }
      setFailed(r?.message ?? (err instanceof ApiError && err.status === 429 ? "Too many tries. Wait a few minutes, then try again." : "Couldn't start your company. Check your connection and try again."));
    }
  };

  return (
    <form ref={form} onSubmit={submit} noValidate className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-lg font-semibold">Set up your company</h1>
        <p className="text-muted-foreground text-sm">
          Signed in as <span className="text-foreground font-medium [overflow-wrap:anywhere]">{who.email}</span>.{" "}
          <button type="button" className="text-link font-medium underline-offset-4 hover:underline" onClick={() => forget().then(onSignedOut)}>
            Use another account
          </button>
        </p>
      </div>

      <Field label="Company name" error={errors.name}>
        {(p) => <Input {...p} value={name} autoComplete="organization" maxLength={120} onChange={(e) => (setName(e.target.value), clear("name"), clear("slug"))} />}
      </Field>

      <Field
        label="Company address"
        error={slugError}
        hint={domain ? "Your team signs in here. Short and easy to type works best." : "This will be your company's own sign-in address. Until those open, everyone signs in here."}
      >
        {(p) => (
          <div className="space-y-1.5">
            <div className="flex items-center gap-inner">
              <Input
                {...p}
                value={slug}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={SLUG_MAX}
                onChange={(e) => (setOwnSlug(e.target.value.toLowerCase().replace(/\s+/g, "-")), clear("slug"))}
                className="min-w-0 flex-1"
              />
              {domain && <span className="text-muted-foreground shrink-0 text-sm">.{domain}</span>}
            </div>
            <div aria-live="polite">
              {slugFresh?.ok && !slugError && (
                <p className="text-success flex items-center gap-inner text-sm">
                  <CheckCircle2 className="size-4 shrink-0" aria-hidden /> That address is free.
                </p>
              )}
              {slugFresh?.suggestion && (
                <Button type="button" variant="link" size="sm" className="px-0" onClick={() => (setOwnSlug(slugFresh.suggestion!), clear("slug"))}>
                  Use {slugFresh.suggestion} instead
                </Button>
              )}
            </div>
          </div>
        )}
      </Field>

      <Field label="Time zone" error={errors.timezone} hint="Reminders, emails and “today” follow it. Each location can have its own for shift times.">
        {(p) => <Combobox {...p} invalid={!!errors.timezone} value={timezone} options={zoneOptions(timezone)} onValueChange={(v) => v && setTimezone(v)} placeholder="Find a time zone" />}
      </Field>

      {failed && (
        <p role="alert" className="text-destructive flex gap-stack text-sm">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {failed}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        Start your company <ArrowRight />
      </Button>
    </form>
  );
}
