/**
 * Scribe intro to a provider (PRO8, docs/adr/0030), on the Provider panel: who has been
 * introduced, who will be a week before their first shift, and a Send now button.
 */
import { Send } from "lucide-react";
import { INTRO_DAYS_AHEAD, type IntroState } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { post } from "@/lib/api";
import { BASE, errText, useAct, useIntros } from "./api";

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

const STATE: Record<IntroState, { label: string; variant: "success" | "warning" | "secondary" | "info" | "destructive" }> = {
  sent: { label: "Sent", variant: "success" },
  needs_manual: { label: "Open in Gmail to send", variant: "warning" },
  failed: { label: "Didn't send", variant: "destructive" },
  due: { label: "Goes out tonight", variant: "info" },
  scheduled: { label: "Goes out a week before", variant: "secondary" },
  no_email: { label: "Add the provider's email", variant: "warning" },
};

export function ProviderIntrosPanel({ providerId }: { providerId: string }) {
  const q = useIntros(providerId);
  const toast = useToast();
  const send = useAct((scribeId: string) => post<{ status: string }>(`${BASE}/intros/${providerId}/${scribeId}`), [["provider", "intros", providerId]]);
  if (q.isPending) return <Skeleton className="h-24" />;
  if (q.isError || !q.data) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Scribe intros</CardTitle>
        <CardDescription>When a new regular scribe starts with this provider, Roster emails the provider a short intro {INTRO_DAYS_AHEAD} days before the first shift.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {q.data.length === 0 && <p className="text-muted-foreground text-sm">No new regular scribes coming up. Intros appear here when a regular schedule gets a scribe who hasn't worked with this provider.</p>}
        {q.data.map((i) => (
          <div key={i.scribe.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="min-w-0">
              <div className="font-medium">{i.scribe.name}</div>
              <div className="text-muted-foreground text-xs">
                First shift {day(i.firstShift)}
                {i.site ? ` at ${i.site}` : ""}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={STATE[i.state].variant}>{STATE[i.state].label}</Badge>
              {(i.state === "due" || i.state === "scheduled") && (
                <Button
                  size="sm"
                  variant="outline"
                  loading={send.isPending && send.variables === i.scribe.id}
                  onClick={() =>
                    send.mutate(i.scribe.id, {
                      onSuccess: (r) => toast(r.status === "sent" ? "Intro sent" : r.status === "needs_manual" ? "Google isn't connected: open it from Email > Outbox to send" : "Intro recorded"),
                      onError: (e) => toast(errText(e)),
                    })
                  }
                >
                  <Send /> Send now
                </Button>
              )}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
