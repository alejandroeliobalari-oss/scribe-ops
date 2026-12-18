/**
 * Act from the Today cards (TDY4): Suggest and Assign on open shifts, Approve and Decline on what's
 * waiting. Uses the same endpoints and rules as the Open shifts board and the Approvals page.
 */
import { useState } from "react";
import { Link } from "react-router";
import { ApiError } from "@/lib/api";
import { ArrowRight, Check, X } from "lucide-react";
import type { TodayApproval, TodayRow } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/toast";
import { SmartAssignButton } from "@/features/open-shifts/smart-assign";
import { decide, useApprovals, useInvalidateApprovals, type ApprovalItem } from "@/features/approvals/items";

/** Open in the next 48 hours: each row with Suggest (Smart Assign) and Assign (opens the shift). */
export function OpenSoonRows({ rows, label }: { rows: TodayRow[]; label: string }) {
  return (
    <ul className="divide-y text-sm" aria-label={label}>
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-stack gap-y-inner py-row first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1">
            <span className="font-medium">{r.title}</span>
            {r.detail && <p className="text-muted-foreground text-xs break-words">{r.detail}</p>}
          </div>
          <div className="flex items-center gap-inner">
            <SmartAssignButton shiftId={r.id} title={`${r.title}${r.detail ? `, ${r.detail}` : ""}`} />
            {r.link && (
              <Button size="sm" asChild>
                <Link to={r.link} aria-label={`Assign ${r.title}${r.detail ? `, ${r.detail}` : ""}`}>
                  Assign
                </Link>
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

const SHOWN = 4;

/**
 * Waiting for approval: the oldest few with Approve and Decline right here, then a count per kind
 * that opens its page. Narrowed to a Division, only the counts show (the items aren't split by Division).
 */
export function ApprovalsCard({ kinds, label, division }: { kinds: TodayApproval[]; label: string; division?: string | null }) {
  const approvals = useApprovals();
  const invalidate = useInvalidateApprovals();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const items = division ? [] : approvals.items.slice(0, SHOWN);
  const run = async (item: ApprovalItem, approve: boolean) => {
    setBusy(`${item.key}:${approve}`);
    try {
      await decide(item, approve);
      toast(`${approve ? "Approved" : "Denied"}: ${item.who}, ${item.what}.`);
    } catch (e) {
      toast(e instanceof ApiError && (e.status === 409 || e.status === 404) ? "Someone already decided that one." : "Couldn't save that. Try again.", "error");
    } finally {
      setBusy(null);
      void invalidate();
    }
  };
  return (
    <div className="space-y-3">
      {!division && approvals.isPending && (
        <div className="space-y-2" aria-hidden>
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      )}
      {items.length > 0 && (
        <ul className="divide-y text-sm" aria-label={label}>
          {items.map((it) => (
            <li key={it.key} className="flex flex-wrap items-center gap-x-stack gap-y-inner py-row first:pt-0">
              <div className="min-w-0 flex-1">
                <Link to={it.link} className="font-medium hover:underline">
                  {it.who} · {it.what}
                </Link>
                <p className="text-muted-foreground text-xs break-words">
                  {it.when}
                  {it.flag ? ` · ${it.flag}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-inner">
                <Button size="sm" variant="outline" loading={busy === `${it.key}:false`} disabled={!!busy} onClick={() => void run(it, false)} aria-label={`${it.denyLabel}: ${it.who}, ${it.what}`}>
                  <X /> {it.denyLabel}
                </Button>
                <Button size="sm" loading={busy === `${it.key}:true`} disabled={!!busy} onClick={() => void run(it, true)} aria-label={`${it.approveLabel}: ${it.who}, ${it.what}`}>
                  <Check /> {it.approveLabel}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ul className="flex flex-wrap gap-inner text-sm" aria-label="Waiting by kind">
        {kinds.map((a) => (
          <li key={a.key}>
            <Link to={a.link} className="hover:bg-accent inline-flex items-center gap-inner rounded-pill border px-2.5 py-1">
              {a.label} <CountBadge count={a.count} />
            </Link>
          </li>
        ))}
      </ul>
      {!division && approvals.items.length > SHOWN && (
        <Link to="/approvals" className="text-link inline-flex items-center gap-inner text-sm hover:underline">
          All {approvals.items.length} on Approvals <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      )}
    </div>
  );
}
