/**
 * First-run setup on the Calendar (FIR1): for a new organization's senior managers, the few things
 * Roster needs before the calendar is useful. Each step links to where it's done; the card goes
 * away when every step is done, or when dismissed.
 */
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Circle, X } from "lucide-react";
import type { CalendarLookups, TeamMemberView } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useEmailStatus } from "@/components/email/google-status";
import { useCan } from "@/lib/auth";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

const KEY = "roster.calendar.setupDismissed";

export function SetupChecklist({ lookups }: { lookups: CalendarLookups }) {
  const canTeam = useCan("team");
  const canSettings = useCan("settings");
  const canSetUp = canTeam && canSettings;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  });
  const email = useEmailStatus();
  const members = useQuery({ queryKey: liveKey("team", "members"), queryFn: () => get<TeamMemberView[]>("/api/team/members"), enabled: canSetUp && !dismissed });
  if (!canSetUp || dismissed || email.isPending || members.isPending) return null;
  const steps = [
    { done: !!email.data?.google, label: "Connect Google for sign-in, mail and calendar", to: "/settings" },
    { done: lookups.sites.length > 0, label: "Add your sites", to: "/sites" },
    { done: (members.data ?? []).some((m) => m.role === "chief_scribe"), label: "Invite your Chief Scribes", to: "/settings" },
    { done: lookups.scribes.length > 0, label: "Import your scribes", to: "/import" },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (!left) return null;
  return (
    <section aria-labelledby="setup-title" className="bg-card rounded-card border p-4">
      <div className="flex items-start gap-stack">
        <div className="min-w-0 flex-1">
          <h2 id="setup-title" className="text-title-card font-semibold">
            Set up Roster
          </h2>
          <p className="text-muted-foreground text-sm">
            {left} of {steps.length} steps left before the calendar is ready to use.
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Hide setup steps"
          onClick={() => {
            setDismissed(true);
            try {
              localStorage.setItem(KEY, "1");
            } catch {
              /* private mode */
            }
          }}
        >
          <X />
        </Button>
      </div>
      <ol className="mt-3 grid gap-inner text-sm sm:grid-cols-2">
        {steps.map((s) => (
          <li key={s.label} className="flex items-center gap-stack">
            {s.done ? <CheckCircle2 className="text-success size-4 shrink-0" aria-label="Done" /> : <Circle className="text-muted-foreground size-4 shrink-0" aria-label="To do" />}
            {s.done ? (
              <span className="text-muted-foreground line-through">{s.label}</span>
            ) : (
              <Link to={s.to} className="text-link inline-flex items-center gap-inner hover:underline">
                {s.label} <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
