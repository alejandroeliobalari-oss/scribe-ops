/**
 * Coverage: shifts in the next couple of days the scribe hasn't confirmed (SEC3, docs/adr/0047).
 * How many days ahead is Settings > Filling shifts, "Show unconfirmed shifts on Coverage".
 */
import { MessageSquare, Phone } from "lucide-react";
import { formatShiftWhen } from "@scribe-ops/shared";
import { SectionHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useUnconfirmed } from "./api";

export function UnconfirmedShifts() {
  const q = useUnconfirmed();
  const list = q.data ?? [];
  if (!list.length) return null;
  return (
    <section className="space-y-2" aria-labelledby="unconfirmed-shifts">
      <SectionHeader id="unconfirmed-shifts" title="Not confirmed yet" />
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {list.slice(0, 30).map((u) => {
            const tel = u.scribePhone?.replace(/[^\d+]/g, "");
            const when = formatShiftWhen({ startsAt: u.startsAt, endsAt: u.endsAt, siteTimezone: u.timezone });
            return (
              <div key={u.id} className="flex flex-wrap items-center justify-between gap-stack px-4 py-2.5">
                <div className="min-w-0">
                  <div className="font-medium">{u.scribeName}</div>
                  <div className="text-muted-foreground text-xs">
                    {when}, {u.providerName}, {u.siteName}
                  </div>
                </div>
                {tel && (
                  <div className="flex gap-inner">
                    <Button size="sm" variant="outline" asChild>
                      <a href={`tel:${tel}`} aria-label={`Call ${u.scribeName}`}>
                        <Phone /> Call
                      </a>
                    </Button>
                    <Button size="sm" variant="outline" asChild>
                      <a
                        href={`sms:${tel}?body=${encodeURIComponent(`Hi ${u.scribeName?.split(" ")[0] ?? ""}, can you confirm you're set for ${when} with ${u.providerName}? You can tap Confirm in Roster.`)}`}
                        aria-label={`Text ${u.scribeName}`}
                      >
                        <MessageSquare /> Text
                      </a>
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>
    </section>
  );
}
