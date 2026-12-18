/**
 * Owned by workstream: Phone, approvals and help (round two WS9, docs/adr/0033).
 * Approvals: every pickup, swap, time card correction, Short Notice time off, call-out and
 * overtime waiting for this manager, in one phone-first list. Swipe a row (MOB2), tap its
 * buttons, or tick several and approve them together (MOB1).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { CheckCheck, Inbox, Undo2 } from "lucide-react";
import { PageHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/toast";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { timeAgo } from "@/components/assistant/api";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SwipeRow } from "@/features/approvals/swipe-row";
import {
  APPROVAL_KIND_LABEL,
  APPROVAL_KINDS,
  decide,
  useApprovals,
  useInvalidateApprovals,
  type ApprovalItem,
  type ApprovalKind,
} from "@/features/approvals/items";

/** Seconds a swiped row waits before it is sent, so a slip can be undone. */
const UNDO_MS = 4000;

type Pending = { approve: boolean; timer: ReturnType<typeof setTimeout> };

function outcome(e: unknown): "handled" | "failed" {
  return e instanceof ApiError && (e.status === 409 || e.status === 404) ? "handled" : "failed";
}

export function ApprovalsPage() {
  const { items, isPending, failed, refetch } = useApprovals();
  const invalidate = useInvalidateApprovals();
  const toast = useToast();
  const [kind, setKind] = useState<ApprovalKind | "all">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Map<string, Pending>>(new Map());
  const [bulkRunning, setBulkRunning] = useState(false);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const counts = useMemo(() => {
    const m = new Map<ApprovalKind, number>();
    for (const i of items) m.set(i.kind, (m.get(i.kind) ?? 0) + 1);
    return m;
  }, [items]);
  const shown = kind === "all" ? items : items.filter((i) => i.kind === kind);
  // Ticked rows that are still waiting (others may have decided some meanwhile).
  const chosen = shown.filter((i) => selected.has(i.key));
  const selectable = shown.filter((i) => !i.warnings.length);

  // Leaving the page sends whatever was swiped: the undo window only lasts while you can see it.
  useEffect(
    () => () => {
      for (const [key, p] of pendingRef.current) {
        clearTimeout(p.timer);
        const item = itemsRef.current.find((i) => i.key === key);
        if (item) void decide(item, p.approve).catch(() => undefined);
      }
    },
    [],
  );
  const mark = (key: string, on: boolean) =>
    setBusy((b) => {
      const n = new Set(b);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });

  const run = async (item: ApprovalItem, approve: boolean) => {
    mark(item.key, true);
    try {
      await decide(item, approve);
      toast(`${approve ? (item.approveLabel === "OK" ? "OK'd" : "Approved") : "Declined"}: ${item.who}`);
    } catch (e) {
      toast(outcome(e) === "handled" ? "Someone already decided that one" : errorText(e), "error");
    } finally {
      mark(item.key, false);
      setSelected((s) => {
        const n = new Set(s);
        n.delete(item.key);
        return n;
      });
      await invalidate();
    }
  };

  /** A swipe waits UNDO_MS before it is sent. */
  const swipe = (item: ApprovalItem, approve: boolean) => {
    const timer = setTimeout(() => {
      setPending((p) => {
        const n = new Map(p);
        n.delete(item.key);
        return n;
      });
      void run(item, approve);
    }, UNDO_MS);
    setPending((p) => new Map(p).set(item.key, { approve, timer }));
  };
  const undo = (key: string) =>
    setPending((p) => {
      const n = new Map(p);
      const x = n.get(key);
      if (x) clearTimeout(x.timer);
      n.delete(key);
      return n;
    });

  const toggle = (item: ApprovalItem) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(item.key)) n.delete(item.key);
      else {
        // Only one request per Shift: approving one closes the others.
        if (item.group) for (const o of items) if (o.group === item.group) n.delete(o.key);
        n.add(item.key);
      }
      return n;
    });
  const allTicked = selectable.length > 0 && selectable.every((i) => selected.has(i.key));
  const tickAll = () =>
    setSelected(() => {
      if (allTicked) return new Set();
      const n = new Set<string>();
      const groups = new Set<string>();
      for (const i of selectable) {
        if (i.group && groups.has(i.group)) continue;
        if (i.group) groups.add(i.group);
        n.add(i.key);
      }
      return n;
    });

  const bulk = async () => {
    setBulkRunning(true);
    let ok = 0;
    let handled = 0;
    let bad = 0;
    // One at a time: the API keeps its usual checks, and a pickup approved first closes the rest.
    for (const item of chosen) {
      mark(item.key, true);
      try {
        await decide(item, true);
        ok += 1;
      } catch (e) {
        if (outcome(e) === "handled") handled += 1;
        else bad += 1;
      }
      mark(item.key, false);
    }
    setSelected(new Set());
    setBulkRunning(false);
    await invalidate();
    const parts = [`Approved ${ok}`];
    if (handled) parts.push(`${handled} already decided`);
    if (bad) parts.push(`${bad} couldn't be approved (open them to see why)`);
    toast(parts.join(", "), bad ? "error" : "success");
  };

  return (
    <div className="space-y-4 pb-16">
      <PageHeader
        title="Approvals"
        description="Everything waiting for your yes or no. Swipe right to approve and left to decline, or tick several and approve them together."
      />

      <div role="group" aria-label="Show" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
        <FilterChip active={kind === "all"} onClick={() => setKind("all")} label="All" count={items.length} />
        {APPROVAL_KINDS.filter((k) => counts.get(k)).map((k) => (
          <FilterChip key={k} active={kind === k} onClick={() => setKind(k)} label={APPROVAL_KIND_LABEL[k]} count={counts.get(k) ?? 0} />
        ))}
      </div>

      {failed > 0 && <QueryError message="Some lists didn't load, so this may not be everything." onRetry={refetch} />}

      {isPending ? (
        <Card className="space-y-3 p-4">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </Card>
      ) : shown.length === 0 ? (
        <EmptyState icon={Inbox} title="Nothing waiting">
          New pickups, swaps, time card corrections and time off show up here, and on your phone as notifications you can approve.
        </EmptyState>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <div className="text-muted-foreground flex items-center gap-3 border-b px-4 py-2 text-xs">
            <Checkbox checked={allTicked} onChange={tickAll} disabled={!selectable.length} aria-label="Tick every row without warnings" />
            <span>{allTicked ? "All ticked" : "Tick all"}{selectable.length < shown.length ? " (rows with warnings are left out)" : ""}</span>
          </div>
          <ul aria-label="Waiting for approval" className="divide-y">
            {shown.map((item) => (
              <li key={item.key}>
                {pending.has(item.key) ? (
                  <PendingRow item={item} approve={pending.get(item.key)!.approve} onUndo={() => undo(item.key)} />
                ) : (
                  <SwipeRow
                    approveLabel={item.approveLabel}
                    declineLabel={item.denyLabel}
                    disabled={busy.has(item.key) || bulkRunning}
                    onApprove={() => swipe(item, true)}
                    onDecline={() => swipe(item, false)}
                  >
                    <Row
                      item={item}
                      ticked={selected.has(item.key)}
                      onTick={() => toggle(item)}
                      busy={busy.has(item.key) || bulkRunning}
                      onApprove={() => run(item, true)}
                      onDecline={() => run(item, false)}
                    />
                  </SwipeRow>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {chosen.length > 0 && (
        <div className="bg-card/95 supports-[backdrop-filter]:bg-card/85 fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 border-t px-4 py-2.5 backdrop-blur md:sticky md:bottom-4 md:rounded-lg md:border md:shadow-sm">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <span className="text-sm">
              {chosen.length} ticked
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setSelected(new Set())} disabled={bulkRunning}>
                Clear
              </Button>
              <Button onClick={bulk} loading={bulkRunning}>
                <CheckCheck /> Approve {chosen.length}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function errorText(e: unknown): string {
  const body = e instanceof ApiError ? (e.body as { message?: string } | null) : null;
  return body?.message ?? "Couldn't do that. Try again.";
}

function FilterChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "focus-visible:ring-ring/50 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm outline-none focus-visible:ring-[3px]",
        active ? "border-primary bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:bg-accent",
      )}
    >
      {label}
      <span className={cn("rounded-full px-1.5 text-xs tabular-nums", active ? "bg-primary/15" : "bg-muted")}>{count}</span>
    </button>
  );
}

function Row({
  item,
  ticked,
  onTick,
  busy,
  onApprove,
  onDecline,
}: {
  item: ApprovalItem;
  ticked: boolean;
  onTick: () => void;
  busy: boolean;
  onApprove: () => void;
  onDecline: () => void;
}) {
  return (
    <div className={cn("flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4", ticked && "bg-primary/5")}>
      <div className="flex min-w-0 flex-1 gap-3">
        <Checkbox className="mt-1" checked={ticked} onChange={onTick} aria-label={`Tick ${item.who}: ${item.what}`} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm">
              <span className="font-medium">{item.who}</span> {item.what}
            </span>
            <Badge variant="outline" className="text-[0.6875rem]">
              {APPROVAL_KIND_LABEL[item.kind]}
            </Badge>
            {item.flag && <Badge variant={item.kind === "call_out" ? "destructive" : "warning"}>{item.flag}</Badge>}
          </div>
          <div className="text-sm">{item.when}</div>
          {item.detail && <div className="text-muted-foreground text-xs">{item.detail}</div>}
          <ShiftWarnings warnings={item.warnings} className="mt-1" />
          <div className="text-muted-foreground mt-0.5 text-xs">
            {item.kind !== "time_card" && item.kind !== "overtime" && <>Asked {timeAgo(item.createdAt)} · </>}
            <Link to={item.link} className="hover:text-foreground underline underline-offset-2">
              Open {APPROVAL_KIND_LABEL[item.kind].toLowerCase()}
            </Link>
          </div>
        </div>
      </div>
      <div className="flex shrink-0 justify-end gap-2 pl-7 sm:pl-0">
        <Button size="sm" variant="outline" disabled={busy} onClick={onDecline} aria-label={`${item.denyLabel}: ${item.who}`}>
          {item.denyLabel}
        </Button>
        <Button size="sm" loading={busy} onClick={onApprove} aria-label={`${item.approveLabel}: ${item.who}`}>
          {item.approveLabel}
        </Button>
      </div>
    </div>
  );
}

function PendingRow({ item, approve, onUndo }: { item: ApprovalItem; approve: boolean; onUndo: () => void }) {
  return (
    <div className={cn("flex items-center justify-between gap-3 px-4 py-3 text-sm", approve ? "bg-success/10" : "bg-destructive/5")} role="status">
      <span>
        {approve ? (item.approveLabel === "OK" ? "OK'ing" : "Approving") : "Declining"} <span className="font-medium">{item.who}</span>…
      </span>
      <Button size="sm" variant="outline" onClick={onUndo}>
        <Undo2 /> Undo
      </Button>
    </div>
  );
}
