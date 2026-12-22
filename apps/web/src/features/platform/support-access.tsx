/**
 * Settings > Security, "Support access" (docs/adr/0071): let Roster support look around for a set
 * time, end it early, and see everything they opened. Choice of time then reason, after Bonsai's and
 * Causal's support access settings (Refero).
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { SUPPORT_HOURS, SUPPORT_HOURS_LABEL, type SupportGrantView } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, get, post } from "@/lib/api";

const KEY = ["security", "support-access"];
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const said = (e: unknown) => (e instanceof ApiError && (e.body as { message?: string } | null)?.message) || "Couldn't save that. Try again.";

export function SupportAccessCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: KEY, queryFn: () => get<SupportGrantView[]>("/api/support-access") });
  const save = (rows: SupportGrantView[]) => qc.setQueryData(KEY, rows);
  const [hours, setHours] = useState("4");
  const [reason, setReason] = useState("");
  const grant = useMutation({ mutationFn: () => post<SupportGrantView[]>("/api/support-access", { hours: Number(hours), reason: reason.trim() || null }) });
  const end = useMutation({ mutationFn: () => post<SupportGrantView[]>("/api/support-access/end", {}) });
  const active = list.data?.find((g) => g.active);
  const past = list.data?.filter((g) => !g.active) ?? [];
  return (
    <Card id="support-access">
      <CardHeader
        title="Support access"
        description="Roster support can't see inside your company unless you let them. They can look at pages but not change anything, and never see messages, email, files or exports."
      />
      <CardContent className="space-y-4">
        {list.isError ? (
          <QueryError message="Couldn't load support access." onRetry={() => list.refetch()} />
        ) : active ? (
          <div role="group" aria-label="Access now" className="space-y-3 rounded-control border p-3">
            <div className="flex flex-wrap items-center justify-between gap-stack">
              <p className="text-sm">
                <Badge variant="success" className="mr-2">
                  <ShieldCheck aria-hidden /> On
                </Badge>
                Until {when(active.endsAt)}, turned on by {active.grantedBy}
              </p>
              <Button
                variant="outline"
                size="sm"
                loading={end.isPending}
                onClick={() => end.mutate(undefined, { onSuccess: (rows) => (save(rows), toast("Support access ended.")), onError: (e) => toast(said(e), "error") })}
              >
                End access now
              </Button>
            </div>
            {active.reason && <p className="text-muted-foreground text-sm">{active.reason}</p>}
            <Views grant={active} />
          </div>
        ) : (
          <form
            className="max-w-form space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              grant.mutate(undefined, { onSuccess: (rows) => (save(rows), setReason(""), toast("Roster support can look around now.")), onError: (err) => toast(said(err), "error") });
            }}
          >
            <Field label="Let support in for">
              <NativeSelect value={hours} onChange={(e) => setHours(e.target.value)} className="w-40">
                {SUPPORT_HOURS.map((h) => (
                  <NativeSelectOption key={h} value={String(h)}>
                    {SUPPORT_HOURS_LABEL[h]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <div className="space-y-1.5">
              <Field label="What should they look at?" optional>
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={2} />
              </Field>
              <NoPatientInfo />
            </div>
            <Button type="submit" variant="outline" loading={grant.isPending} disabled={list.isPending}>
              Let support in
            </Button>
          </form>
        )}
        {past.length > 0 && (
          <details className="text-sm">
            <summary className="text-link min-h-6 cursor-pointer">Earlier support access ({past.length})</summary>
            <ul className="mt-2 divide-y rounded-control border" aria-label="Earlier support access">
              {past.map((g) => (
                <li key={g.id} className="space-y-2 px-3 py-row">
                  <p>
                    {when(g.createdAt)} to {when(g.endedAt ?? g.endsAt)}
                    <span className="text-muted-foreground">
                      {" "}
                      · turned on by {g.grantedBy}
                      {g.endedBy && `, ended by ${g.endedBy}`}
                    </span>
                  </p>
                  <Views grant={g} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

/** What support opened, one line per part of Roster, with each address underneath on demand. */
function Views({ grant }: { grant: SupportGrantView }) {
  if (!grant.views.length) return <EmptyState size="compact" title={grant.active ? "Support hasn't opened anything yet." : "Support didn't open anything."} className="py-0" />;
  const areas = new Map<string, SupportGrantView["views"]>();
  for (const v of grant.views) areas.set(v.area, [...(areas.get(v.area) ?? []), v]);
  return (
    <details className="text-sm">
      <summary className="text-link min-h-6 cursor-pointer">
        What support opened ({areas.size} {areas.size === 1 ? "area" : "areas"})
      </summary>
      <ul className="mt-2 space-y-2">
        {[...areas].map(([area, views]) => (
          <li key={area}>
            <span className="font-medium">{area}</span>
            <span className="text-muted-foreground">
              {" "}
              · {[...new Set(views.map((v) => v.who))].join(", ")}, last {when(views[0]!.lastAt)}
            </span>
            <p className="text-muted-foreground text-xs break-words">
              {views.slice(0, 20).map((v) => `${v.path.replace("/api/", "")}${v.views > 1 ? ` (${v.views} times)` : ""}`).join(", ")}
              {views.length > 20 && `, and ${views.length - 20} more`}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
