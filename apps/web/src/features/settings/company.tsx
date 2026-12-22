/**
 * Settings > Company (multi-company M6, docs/adr/0073): the company's name and the name its emails
 * come from, its logo, time zone, who may sign in, and the numbers it texts from. Built from the
 * kit (Field, FileDrop from React Bits Pro forms-7, confirm); no new components. Layout follows
 * Attio and Loom's workspace pages: name first, then the logo beside its upload.
 *
 * CompanyDetailsCard and CompanyLogoCard stand alone, so first-run setup (M4) can show them too.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { CompanyDetailsInput, SignInRuleInput, type CompanyNumber, type CompanySettings, type SignInRuleLockout } from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { FileDrop } from "@/components/ui/file-drop";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { CompanyTimeZoneCard } from "@/features/company/time-zone-card";
import { errorMessage } from "@/features/directory/shared";
import { ApiError, api, get } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { resizeLogo } from "./logo-file";

const KEY = liveKey("company", "settings");
const useCompany = () => useQuery({ queryKey: KEY, queryFn: () => get<CompanySettings>("/api/company") });

/** The API explains what's wrong in `message`; other failures get the usual wording. */
const problemText = (e: unknown) => (e instanceof ApiError && (e.body as { message?: string } | null)?.message) || errorMessage(e);

/** Saves a part of the company, then has every part of the app that shows it read it again. */
function useSaveCompany<V>(send: (v: V) => Promise<CompanySettings>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: async (s) => {
      qc.setQueryData(KEY, s);
      await Promise.all([qc.invalidateQueries({ queryKey: ["me"] }), qc.invalidateQueries({ queryKey: ["address-info"] })]);
    },
  });
}

export function CompanyPage() {
  const q = useCompany();
  if (q.isError) return <QueryError className="rounded-card border" message="Couldn't load your company's settings." onRetry={() => q.refetch()} />;
  return (
    <>
      <CompanyDetailsCard />
      <CompanyLogoCard />
      <CompanyTimeZoneCard />
      <SignInRuleCard />
      <NumbersCard />
    </>
  );
}

export function CompanyDetailsCard() {
  const q = useCompany();
  const canEdit = useCan("settings");
  const toast = useToast();
  const [name, setName] = React.useState("");
  const [sender, setSender] = React.useState("");
  const [errors, setErrors] = React.useState<{ name?: string; senderName?: string }>({});
  const saved = q.data;
  React.useEffect(() => {
    if (saved) (setName(saved.name), setSender(saved.senderName ?? ""));
  }, [saved?.name, saved?.senderName]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useSaveCompany((v: CompanyDetailsInput) => api<CompanySettings>("/api/company", { method: "PUT", body: JSON.stringify(v) }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = CompanyDetailsInput.safeParse({ name, senderName: sender.trim() || null });
    if (!parsed.success) {
      const f: typeof errors = {};
      for (const i of parsed.error.issues) f[i.path[0] as keyof typeof f] ??= i.message;
      return setErrors(f);
    }
    setErrors({});
    save.mutate(parsed.data, { onSuccess: () => toast("Company details saved."), onError: (err) => toast(problemText(err), "error") });
  };

  return (
    <Card id="company-details">
      <CardHeader>
        <CardTitle>Company details</CardTitle>
        <CardDescription>Your name appears in emails, texts and invites, and on your sign-in page.</CardDescription>
      </CardHeader>
      <CardContent>
        {!saved ? (
          <Skeleton className="h-40" />
        ) : (
          <form onSubmit={submit} noValidate className="max-w-md space-y-4">
            <Field label="Company name" error={errors.name} hint={saved.address ? `Your address stays ${saved.address}.` : undefined}>
              <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} autoComplete="organization" />
            </Field>
            <Field
              label="Notice sender name"
              optional
              error={errors.senderName}
              hint={
                saved.gmail
                  ? `Who automatic emails are from. They still go out from ${saved.gmail}. Leave empty to use that account's own name.`
                  : "Who automatic emails are from, once a Gmail account is connected in Settings > Email and Google. Leave empty to use that account's own name."
              }
            >
              <Input value={sender} onChange={(e) => setSender(e.target.value)} disabled={!canEdit} autoComplete="off" />
            </Field>
            {canEdit && (
              <Button type="submit" loading={save.isPending}>
                Save details
              </Button>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function CompanyLogoCard() {
  const q = useCompany();
  const canEdit = useCan("settings");
  const toast = useToast();
  const confirm = useConfirm();
  const [problem, setProblem] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);
  const upload = useSaveCompany((dataUrl: string) => api<CompanySettings>("/api/company/logo", { method: "PUT", body: JSON.stringify({ dataUrl }) }));
  const remove = useSaveCompany((_: void) => api<CompanySettings>("/api/company/logo", { method: "DELETE" }));
  const busy = reading || upload.isPending || remove.isPending;
  const url = q.data?.logoUrl;

  const pick = async (file: File | null) => {
    if (!file) return;
    setProblem(null);
    setReading(true);
    try {
      const dataUrl = await resizeLogo(file);
      upload.mutate(dataUrl, { onSuccess: () => toast("Logo saved."), onError: (e) => setProblem(problemText(e)) });
    } catch {
      setProblem("Couldn't read that picture. Try a PNG or JPEG.");
    } finally {
      setReading(false);
    }
  };
  const onRemove = async () => {
    if (await confirm({ title: "Remove your logo?", description: "Roster's own mark shows in the app, and your company name in emails, until you add another.", confirmLabel: "Remove logo", destructive: true }))
      remove.mutate(undefined, { onSuccess: () => toast("Logo removed."), onError: (e) => setProblem(problemText(e)) });
  };

  return (
    <Card id="company-logo">
      <CardHeader>
        <CardTitle>Logo</CardTitle>
        <CardDescription>Shown at the top of the app, on client and provider pages, on your sign-in page and in emails.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!q.data ? (
          <Skeleton className="h-24" />
        ) : (
          <div className="grid max-w-xl gap-group sm:grid-cols-2">
            {/* Always on white, as in emails, so a dark logo reads in dark mode too. */}
            <div className="flex min-h-28 items-center justify-center rounded-control border bg-white p-4">
              {url ? <img src={url} alt={`${q.data.name} logo`} className="max-h-16 max-w-full object-contain" /> : <span className="text-sm text-neutral-600">No logo yet</span>}
            </div>
            {canEdit && <FileDrop file={null} onFile={(f) => void pick(f)} accept="image/png,image/jpeg,image/webp" label={busy ? "Saving…" : url ? "Change logo" : "Upload logo"} hint="PNG or JPEG. A wide logo on a clear background works best." disabled={busy} />}
          </div>
        )}
        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
        {url && canEdit && (
          <Button type="button" size="sm" variant="ghost" onClick={() => void onRemove()} disabled={busy}>
            <Trash2 /> Remove logo
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

const splitDomains = (s: string) => s.split(/[\s,;]+/).filter(Boolean);

export function SignInRuleCard() {
  const q = useCompany();
  const canEdit = useCan("settings");
  const toast = useToast();
  const confirm = useConfirm();
  const [text, setText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const saved = q.data?.signInDomains.join(", ");
  React.useEffect(() => {
    if (saved !== undefined) setText(saved);
  }, [saved]);
  const save = useSaveCompany((v: SignInRuleInput) => api<CompanySettings>("/api/company/sign-in-rule", { method: "PUT", body: JSON.stringify(v) }));

  const send = (v: SignInRuleInput) =>
    save.mutate(v, {
      onSuccess: (s) => toast(s.signInDomains.length ? `Only ${s.signInDomains.join(", ")} can sign in now.` : "Any email domain can sign in now."),
      onError: async (e) => {
        const body = e instanceof ApiError && e.status === 409 ? (e.body as SignInRuleLockout | { error: "own_email" } | null) : null;
        if (body?.error !== "locks_out") return setError(problemText(e));
        const others = body.count - body.names.length;
        const ok = await confirm({
          title: `Lock out ${body.count} ${body.count === 1 ? "person" : "people"}?`,
          description: `${body.names.join(", ")}${others > 0 ? ` and ${others} more` : ""} sign in with another email domain. They won't be able to sign in again until you change their email or this rule.`,
          confirmLabel: "Save and lock them out",
          cancelLabel: "Go back",
          destructive: true,
        });
        if (ok) send({ ...v, confirm: true });
      },
    });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = SignInRuleInput.safeParse({ domains: splitDomains(text) });
    if (!parsed.success) return setError(parsed.error.issues[0]!.message);
    setError(null);
    send(parsed.data);
  };

  return (
    <Card id="sign-in-rule">
      <CardHeader>
        <CardTitle>Sign-in rule</CardTitle>
        <CardDescription>
          Limit which email addresses your managers and workers sign in with. People still need an invite. Client and provider logins aren't limited.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!q.data ? (
          <Skeleton className="h-24" />
        ) : (
          <form onSubmit={submit} noValidate className="max-w-md space-y-4">
            <Field label="Allowed email domains" optional error={error} hint="Example: yourcompany.com. Separate several with commas. Leave empty to allow any.">
              <Input value={text} onChange={(e) => setText(e.target.value)} disabled={!canEdit} inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </Field>
            {canEdit && (
              <Button type="submit" loading={save.isPending}>
                Save sign-in rule
              </Button>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

const NUMBER_TEXT: Record<CompanyNumber["kind"], string> = {
  own: "Only your company uses this number.",
  shared: "Roster's shared number. Messages are matched to your team by the sender's phone.",
  none: "No number yet.",
};

/** Read only: numbers live on Roster's own provider accounts, so Roster assigns them (docs/adr/0073). */
export function NumbersCard() {
  const q = useCompany();
  const rows = q.data && ([["Text messages", q.data.sms], ["WhatsApp", q.data.whatsapp]] as const);
  return (
    <Card id="company-numbers">
      <CardHeader>
        <CardTitle>Messaging numbers</CardTitle>
        <CardDescription>The numbers your team gets texts from and sends WhatsApp messages to. Roster sets these up; ask Roster support for a number of your own.</CardDescription>
      </CardHeader>
      <CardContent>
        {!rows ? (
          <Skeleton className="h-24" />
        ) : (
          <ul className="max-w-xl divide-y">
            {rows.map(([label, n]) => (
              <li key={label} className="flex items-start justify-between gap-group py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <h3 className="text-sm font-medium">{label}</h3>
                  <div className="text-sm">
                    {n.number && <span className="block tabular-nums">{n.number}</span>}
                    <span className="text-muted-foreground">{NUMBER_TEXT[n.kind]}</span>
                  </div>
                </div>
                {n.kind !== "none" && <Badge variant={n.on ? "success" : "secondary"}>{n.on ? "On" : "Off"}</Badge>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
