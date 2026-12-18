/**
 * Provider tools under the Provider form (workstream 7, docs/adr/0019): onboarding checklist
 * (PRO6), needed skills (PEO6), a read-only schedule link (PRO5) and the monthly pulse (PRO4).
 * Shown when the provider_tools flag is on.
 */
import { useState } from "react";
import { Copy, Link2, Send, Star } from "lucide-react";
import { PROVIDER_ONBOARDING_ITEMS, SUGGESTED_SKILLS } from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api, del } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { useFlag } from "@/lib/flags";
import { formatDay } from "@/features/calendar/lib";
import { post, useAct, useProviderTools } from "@/features/attendance/api";
import { errText } from "./scribe-panel";

const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

export function ProviderToolsPanel({ providerId }: { providerId: string }) {
  const on = useFlag("provider_tools");
  const pulseOn = useFlag("provider_pulse");
  const canEdit = useCan("edit_directory");
  const q = useProviderTools(on ? providerId : null);
  const toast = useToast();
  const confirm = useConfirm();
  const [link, setLink] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const check = useAct(({ key, done }: { key: string; done: boolean }) => put(`/api/provider-tools/${providerId}/onboarding`, { key, done }), ["provider"]);
  const skills = useAct((neededSkills: string[]) => put(`/api/provider-tools/${providerId}/skills`, { neededSkills }), ["provider"]);
  const makeLink = useAct(() => post<{ url: string }>(`/api/provider-tools/${providerId}/share-link`), ["provider"]);
  const dropLink = useAct(() => del(`/api/provider-tools/${providerId}/share-link`), ["provider"]);
  const pulse = useAct(() => post<{ status: string }>(`/api/provider-tools/${providerId}/pulse`), ["provider"]);
  if (!on) return null;
  if (q.isPending) return <Skeleton className="h-40" />;
  const p = q.data;
  if (!p) return null;
  const copy = async (url: string) => {
    await navigator.clipboard?.writeText(url).catch(() => undefined);
    toast("Link copied.");
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Provider setup</CardTitle>
        <CardDescription>Onboarding, the skills their scribe needs, and what the provider sees.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <section className="space-y-2">
          <div className="text-sm font-medium">Onboarding checklist</div>
          {PROVIDER_ONBOARDING_ITEMS.map((i) => {
            const done = p.onboarding[i.key];
            return (
              <div key={i.key} className="flex items-center gap-stack text-sm">
                <Checkbox
                  id={`pon-${providerId}-${i.key}`}
                  checked={!!done}
                  disabled={!canEdit}
                  onChange={(e) => check.mutate({ key: i.key, done: e.target.checked }, { onError: (err) => toast(errText(err)) })}
                />
                <label htmlFor={`pon-${providerId}-${i.key}`}>{i.label}</label>
                {done && <span className="text-muted-foreground text-xs">{formatDay(done)}</span>}
              </div>
            );
          })}
        </section>

        <section className="space-y-1.5">
          <div className="text-sm font-medium">Skills their scribe needs</div>
          <div className="flex flex-wrap gap-inner">
            {p.neededSkills.length === 0 && <span className="text-muted-foreground text-sm">Any scribe.</span>}
            {p.neededSkills.map((t) => (
              <Badge key={t} variant="secondary">
                {t}
                {canEdit && (
                  <button type="button" aria-label={`Remove ${t}`} className="hover:text-destructive ml-0.5" onClick={() => skills.mutate(p.neededSkills.filter((x) => x !== t))}>
                    ×
                  </button>
                )}
              </Badge>
            ))}
          </div>
          {canEdit && (
            <form
              className="flex gap-stack"
              onSubmit={(e) => {
                e.preventDefault();
                const v = draft.trim();
                if (v && !p.neededSkills.includes(v)) skills.mutate([...p.neededSkills, v], { onError: (err) => toast(errText(err)) });
                setDraft("");
              }}
            >
              <Input aria-label="Add a needed skill" placeholder="e.g. ED" value={draft} onChange={(e) => setDraft(e.target.value)} list={`pskills-${providerId}`} className="w-56" />
              <datalist id={`pskills-${providerId}`}>
                {SUGGESTED_SKILLS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
              <Button type="submit" size="sm" variant="outline">
                Add skill
              </Button>
            </form>
          )}
        </section>

        <section className="space-y-2">
          <div className="text-sm font-medium">Read-only schedule link</div>
          <p className="text-muted-foreground text-xs">The provider opens it without signing in to see who scribes for them in the next 14 days (first names only).</p>
          {link ? (
            <div className="flex gap-stack">
              <Input readOnly value={link} aria-label="Schedule link" onFocus={(e) => e.target.select()} />
              <Button size="sm" variant="outline" onClick={() => copy(link)}>
                <Copy /> Copy
              </Button>
            </div>
          ) : p.hasShareLink ? (
            <p className="text-sm">
              A link is active{p.shareLinkCreatedAt ? ` since ${formatDay(p.shareLinkCreatedAt.slice(0, 10))}` : ""}. For safety it's only shown once; make a new one to copy it again.
            </p>
          ) : null}
          {canEdit && (
            <div className="flex flex-wrap gap-stack">
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  if (p.hasShareLink && !(await confirm({ title: "Make a new link?", description: "The old link stops working.", confirmLabel: "Make new link" }))) return;
                  makeLink.mutate(undefined, { onSuccess: (r) => (setLink(r.url), copy(r.url)), onError: (e) => toast(errText(e)) });
                }}
              >
                <Link2 /> {p.hasShareLink ? "New link" : "Make a link"}
              </Button>
              {p.hasShareLink && (
                <Button size="sm" variant="ghost" onClick={() => dropLink.mutate(undefined, { onSuccess: () => (setLink(null), toast("Link turned off.")) })}>
                  Turn off
                </Button>
              )}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <div className="text-sm font-medium">Monthly pulse</div>
          {p.pulses.length === 0 ? (
            <p className="text-sm">No ratings yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {p.pulses.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-stack">
                  <span className="text-muted-foreground w-16 tabular-nums">{x.period}</span>
                  {x.rating ? (
                    <span className="flex items-center gap-0.5" aria-label={`${x.rating} out of 5`}>
                      {Array.from({ length: 5 }, (_, i) => (
                        <Star key={i} className={i < x.rating! ? "fill-warning text-warning size-3.5" : "text-muted-foreground/40 size-3.5"} aria-hidden />
                      ))}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Sent, no answer yet</span>
                  )}
                  {x.comment && <span className="text-muted-foreground">“{x.comment}”</span>}
                </li>
              ))}
            </ul>
          )}
          {pulseOn && (
            <Button
              size="sm"
              variant="outline"
              disabled={!p.email || pulse.isPending}
              title={p.email ? undefined : "Add the provider's email first"}
              onClick={() =>
                pulse.mutate(undefined, {
                  onSuccess: (r) => toast(r.status === "sent" ? "Pulse sent." : "Pulse saved as a Gmail draft to send."),
                  onError: (e) => toast(errText(e)),
                })
              }
            >
              <Send /> Send this month's pulse
            </Button>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
