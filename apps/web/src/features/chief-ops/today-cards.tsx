/**
 * Today (docs/adr/0038) cards for chief daily operations (docs/adr/0047):
 * - On call (CHF1): who is on call now, or tonight, per Division, with tap to text.
 * - Tomorrow's risk check (CHF2): tomorrow's shifts that could go wrong, the same list each chief
 *   gets as a notification at 3 pm.
 */
import { Link } from "react-router";
import { Missing } from "@/components/ui/text";
import { MessageSquare, Moon, ShieldAlert } from "lucide-react";
import { RISK_LABEL, formatShiftTime, type RiskKind, type RiskShift } from "@scribe-ops/shared";
import { QueryError } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DashCard } from "@/features/manager-ai/today-dashboard";
import { CallListButton } from "./call-list";
import { useOnCallNow, useTomorrowRisks } from "./api";

const smsHref = (phone: string, body?: string) => `sms:${phone.replace(/[^\d+]/g, "")}${body ? `?body=${encodeURIComponent(body)}` : ""}`;

export function OnCallCard() {
  const q = useOnCallNow();
  const d = q.data;
  if (d && !d.rows.length) return null;
  return (
    <DashCard id="today-on-call" title={d?.offHours ? "On call now" : "On call tonight"} icon={Moon} to="/coverage#on-call">
      {q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !d ? (
        <Skeleton className="h-10" />
      ) : (
        <ul className="divide-y text-sm" aria-label={d.offHours ? "On call now" : "On call tonight"}>
          {d.rows.map((r) => (
            <li key={r.divisionId} className="flex flex-wrap items-center justify-between gap-x-stack gap-y-1 py-1.5">
              <span className="min-w-0">
                <span className="text-muted-foreground">{r.divisionName}: </span>
                {r.name ?? <Missing>Nobody set</Missing>}
              </span>
              {r.phone && (
                <a href={smsHref(r.phone)} className="text-link inline-flex min-h-11 items-center gap-1 text-xs tabular-nums sm:min-h-0">
                  <MessageSquare className="size-3.5" aria-hidden /> Text {r.name?.split(" ")[0]}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </DashCard>
  );
}

const RISK_TONE: Record<RiskKind, "attention" | "info" | "outline"> = {
  open: "attention",
  unconfirmed: "attention",
  new_scribe: "info",
  first_day: "info",
  training: "outline",
  overtime: "attention",
};

export function RiskChips({ risks }: { risks: RiskKind[] }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {risks.map((r) => (
        <Badge key={r} variant={RISK_TONE[r]}>
          {RISK_LABEL[r]}
        </Badge>
      ))}
    </span>
  );
}

function RiskLine({ s }: { s: RiskShift }) {
  const label = `${formatShiftTime(s.startsAt, s.timezone)} · ${s.providerName}`;
  return (
    <li className="space-y-1 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-stack gap-y-1">
        <span className="min-w-0 tabular-nums">
          {label}
          <span className="text-muted-foreground"> · {s.scribeName ?? "Open"}</span>
        </span>
        <RiskChips risks={s.risks} />
      </div>
      {(s.risks.includes("open") || (s.risks.includes("unconfirmed") && s.scribePhone)) && (
        <div className="flex flex-wrap gap-inner">
          {s.risks.includes("open") && <CallListButton shiftId={s.id} title={`${label}, ${s.siteName}`} variant="ghost" />}
          {s.risks.includes("unconfirmed") && s.scribePhone && (
            <Button size="sm" variant="ghost" asChild>
              <a href={smsHref(s.scribePhone, `Hi ${s.scribeName?.split(" ")[0] ?? ""}, just checking you're set for tomorrow, ${label} at ${s.siteName}. Please confirm in Roster.`)}>
                <MessageSquare /> Text {s.scribeName?.split(" ")[0]}
              </a>
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

export function TomorrowRisksCard({ division }: { division: string | null }) {
  const q = useTomorrowRisks(division);
  const d = q.data;
  const risky = (d?.shifts ?? []).filter((s) => s.risks.length);
  const fine = (d?.shifts.length ?? 0) - risky.length;
  return (
    <div id="tomorrow-risks" className="scroll-mt-20">
      <DashCard
        id="today-tomorrow-risks"
        title="Tomorrow's risk check"
        icon={ShieldAlert}
        to={d ? `/?view=day&date=${d.date}` : null}
        action={risky.length > 0 ? <Badge variant="attention">{risky.length} to check</Badge> : undefined}
      >
        {q.isError ? (
          <QueryError onRetry={() => q.refetch()} />
        ) : !d ? (
          <Skeleton className="h-16" />
        ) : !d.shifts.length ? (
          <p className="text-muted-foreground text-sm">No shifts tomorrow.</p>
        ) : (
          <>
            {risky.length ? (
              <ul className="divide-y text-sm" aria-label="Tomorrow's shifts to check">
                {risky.slice(0, 8).map((s) => (
                  <RiskLine key={s.id} s={s} />
                ))}
              </ul>
            ) : (
              <p className="text-sm">All {d.shifts.length} shifts tomorrow look fine.</p>
            )}
            {risky.length > 8 && (
              <p className="text-muted-foreground mt-1 text-xs">
                And {risky.length - 8} more.{" "}
                <Link to={`/?view=day&date=${d.date}`} className="text-link hover:underline">
                  See the day
                </Link>
              </p>
            )}
            {risky.length > 0 && fine > 0 && <p className="text-muted-foreground mt-1 text-xs">{fine} other shifts look fine.</p>}
          </>
        )}
      </DashCard>
    </div>
  );
}
