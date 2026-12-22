/**
 * First-run setup on the Calendar (FIR1): for a new organization's senior managers, the few things
 * Roster needs before the calendar is useful. Each step links to where it's done; the card goes
 * away when every step is done, or when dismissed.
 *
 * Design review N4 (Square "Complete your setup 80%", Deputy "Setup tasks 4/7"): one slim progress
 * line above the calendar; the steps open under it on demand, so the week isn't pushed down.
 *
 * Companies that signed up have the fuller list on Today instead (docs/adr/0072), so this one
 * leaves them alone, during that setup and after it.
 */
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, ChevronDown, Circle, X } from "lucide-react";
import type { CalendarLookups, TeamMemberView } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useEmailStatus } from "@/components/email/google-status";
import { useCan, useMe } from "@/lib/auth";
import { useSetup } from "@/features/setup/api";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

const KEY = "roster.calendar.setupDismissed";

export function SetupChecklist({ lookups }: { lookups: CalendarLookups }) {
  const canTeam = useCan("team");
  const canSettings = useCan("settings");
  const canSetUp = canTeam && canSettings;
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  });
  const email = useEmailStatus();
  const members = useQuery({ queryKey: liveKey("team", "members"), queryFn: () => get<TeamMemberView[]>("/api/team/members"), enabled: canSetUp && !dismissed });
  const settingUp = !!useMe().settingUp;
  const setup = useSetup(canSetUp && !dismissed && !settingUp);
  if (settingUp || setup.data || setup.isPending) return null;
  if (!canSetUp || dismissed || email.isPending || members.isPending) return null;
  const steps = [
    { done: !!email.data?.google, label: "Connect Google for sign-in, mail and calendar", to: "/settings" },
    { done: lookups.sites.length > 0, label: "Add your sites", to: "/sites" },
    { done: (members.data ?? []).some((m) => m.role === "chief_scribe"), label: "Invite your Chief Scribes", to: "/settings" },
    { done: lookups.scribes.length > 0, label: "Import your scribes", to: "/import" },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (!left) return null;
  const done = steps.length - left;
  return (
    <section aria-label="Set up Roster" className="bg-card rounded-card border">
      <div className="flex items-center gap-stack px-3 py-1.5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="setup-steps"
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-stack rounded-control text-left text-sm pointer-coarse:min-h-11"
        >
          <span className="font-semibold">Set up Roster</span>
          <span className="bg-muted h-1.5 w-24 shrink-0 overflow-hidden rounded-pill" aria-hidden>
            <span className="bg-brand block h-full rounded-pill" style={{ width: `${(done / steps.length) * 100}%` }} />
          </span>
          <span className="text-muted-foreground tabular-nums">
            {done} of {steps.length} done
          </span>
          <ChevronDown className={cn("text-muted-foreground ml-auto size-4 transition-transform duration-fast", open && "rotate-180")} aria-hidden />
        </button>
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
      <ol id="setup-steps" hidden={!open} className="grid gap-inner border-t px-4 py-3 text-sm sm:grid-cols-2">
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
