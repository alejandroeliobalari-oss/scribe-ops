/**
 * My scribes (docs/adr/0051): the scribes who work with the login's Providers, regular ones first,
 * with photo, full name, work email and work phone (hidden when the scribe hid it).
 */
import { Mail, Phone, Users } from "lucide-react";
import { EmptyState, QueryError } from "@/components/empty-state";
import { ScribeAvatar } from "@/components/scribe-avatar";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { useMyScribes } from "./api";

/** YYYY-MM-DD on this device. */
const ymd = (iso: string) => new Date(iso).toLocaleDateString("en-CA");

export function ScribesView() {
  const me = useMe();
  const q = useMyScribes();
  if (q.isPending) return <Skeleton className="h-48" />;
  if (q.isError) return <QueryError className="rounded-card border" message="Couldn't load your scribes." onRetry={() => q.refetch()} />;
  const many = (me.providers?.length ?? 0) > 1;
  return (
    <div className="space-y-4" data-testid="provider-scribes">
      <div>
        <h1 className="text-lg font-semibold">My scribes</h1>
        <p className="text-muted-foreground text-sm">Your regular scribes, and anyone scheduled with you in the next two weeks.</p>
      </div>
      {q.data.length === 0 ? (
        <EmptyState icon={Users} title="No scribes yet">
          When a scribe is scheduled with you, they show here.
        </EmptyState>
      ) : (
        <ul className="grid gap-stack sm:grid-cols-2">
          {q.data.map((s) => (
            <li key={s.id}>
              <Card className="h-full">
                <CardContent className="flex gap-stack pt-4 text-sm">
                  <ScribeAvatar name={s.name} photoUrl={s.photoUrl} size="lg" />
                  <div className="min-w-0 space-y-1">
                    <p className="font-semibold">{s.name}</p>
                    <p className="text-muted-foreground">
                      {s.providers
                        .map((p) => `${p.regular ? "Regular" : "Covers"}${many ? ` for ${p.name}` : ""}${p.shifts ? `, ${p.shifts} ${p.shifts === 1 ? "shift" : "shifts"} in 90 days` : ""}`)
                        .join(" · ") || "Scheduled with you"}
                    </p>
                    {s.nextShift && <p className="text-muted-foreground">Next with you: {formatDate(ymd(s.nextShift))}</p>}
                    <a className="text-link flex min-h-6 items-center gap-1 break-all py-0.5" href={`mailto:${s.workEmail}`}>
                      <Mail className="size-3.5 shrink-0" aria-hidden /> {s.workEmail}
                    </a>
                    {s.phone && (
                      <a className="text-link flex min-h-6 items-center gap-1 py-0.5" href={`tel:${s.phone.replace(/[^\d+]/g, "")}`}>
                        <Phone className="size-3.5 shrink-0" aria-hidden /> {s.phone}
                      </a>
                    )}
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
