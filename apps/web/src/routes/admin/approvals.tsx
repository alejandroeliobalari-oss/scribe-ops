/**
 * Owned by workstream: Phone, approvals and help (round two WS9, docs/adr/0033).
 * Approvals: every pickup, swap, time card correction, Short Notice time off, call-out and
 * overtime waiting for this manager, in one phone-first list. Swipe a row (MOB2), tap its
 * buttons, or tick several and approve them together (MOB1). Round 3 (W5): each row says what
 * approving does (CVG11), filters only show when something is waiting (CVG10), J and K move and A,
 * D and U approve, decline and undo on a keyboard (CVG12), and Review suggestions join the list (FLO1).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { useLeaving } from "@/lib/leaving";
import { SwipeRow } from "@/features/approvals/swipe-row";
import { ChangedMark, ChangedProvider, ChangesSince } from "@/features/follow-up/changes";
import { SnoozeButton, SnoozedNote } from "@/features/follow-up/snooze";
import type { SnoozeView } from "@scribe-ops/shared";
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
  return (
    <ChangedProvider page="approvals">
      <Approvals />
    </ChangedProvider>
  );
}

function Approvals() {
  const { items, snoozedItems, isPending, failed, refetch } = useApprovals();
  const invalidate = useInvalidateApprovals();
  const toast = useToast();
  const [kind, setKind] = useState<ApprovalKind | "all">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Map<string, Pending>>(new Map());
  const [bulkRunning, setBulkRunning] = useState(false);
  // Keyboard focus row (CVG12) and the most recent swipe-or-key decision, for U to undo.
  const [cursor, setCursor] = useState(0);
  const lastKey = useRef<string | null>(null);
  const shownRef = useRef<ApprovalItem[]>([]);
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
  // MOT4: a decided row folds away instead of the list jumping.
  const rows = useLeaving(isPending ? undefined : shown, (i) => i.key, { resetKey: kind });
  // Ticked rows that are still waiting (others may have decided some meanwhile).
  const chosen = shown.filter((i) => selected.has(i.key));
  const selectable = shown.filter((i) => !i.warnings.length);
  shownRef.current = shown;
  const keyList = shown.filter((i) => !pending.has(i.key));
  const keyRow = keyList.length ? keyList[Math.min(cursor, keyList.length - 1)]!.key : null;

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
      toast(`${approve ? (item.approveLabel === "OK" ? "OK'd" : "Approved") : "Declined"}: ${item.who}.`);
    } catch (e) {
      toast(outcome(e) === "handled" ? "Someone already decided that one." : errorText(e), "error");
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
    lastKey.current = item.key;
  };
  const undo = (key: string) =>
    setPending((p) => {
      const n = new Map(p);
      const x = n.get(key);
      if (x) clearTimeout(x.timer);
      n.delete(key);
      return n;
    });

  // CVG12: J/K (or arrows) move, A approves, D declines, U undoes the last one. Not while typing.
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const list = shownRef.current.filter((i) => !pendingRef.current.has(i.key));
      const k = e.key.toLowerCase();
      if (k === "u") {
        if (lastKey.current && pendingRef.current.has(lastKey.current)) {
          undo(lastKey.current);
          e.preventDefault();
        }
        return;
      }
      if (!list.length) return;
      const at = Math.min(cursor, list.length - 1);
      if (k === "j" || e.key === "ArrowDown") setCursor(Math.min(at + 1, list.length - 1));
      else if (k === "k" || e.key === "ArrowUp") setCursor(Math.max(at - 1, 0));
      else if (k === "a" || k === "d") swipe(list[at]!, k === "a");
      else return;
      e.preventDefault();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cursor],
  );
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKey]);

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
        description="Say yes or no to scribes' requests. Swipe right to approve and left to decline, or tick several and approve them together."
      />
      <ChangesSince />

      {items.length > 0 && counts.size > 1 && (
        <div role="group" aria-label="Show" className="-mx-4 flex gap-inner overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
          <FilterChip active={kind === "all"} onClick={() => setKind("all")} label="All" count={items.length} />
          {APPROVAL_KINDS.filter((k) => counts.get(k)).map((k) => (
            <FilterChip key={k} active={kind === k} onClick={() => setKind(k)} label={APPROVAL_KIND_LABEL[k]} count={counts.get(k) ?? 0} />
          ))}
        </div>
      )}
      {items.length > 0 && (
        <p className="text-muted-foreground hidden text-xs pointer-fine:md:block">
          On a keyboard: <kbd>J</kbd> and <kbd>K</kbd> move, <kbd>A</kbd> approves, <kbd>D</kbd> declines, <kbd>U</kbd> undoes.
        </p>
      )}

      {failed > 0 && <QueryError message="Some lists didn't load, so this may not be everything." onRetry={refetch} />}

      {isPending ? (
        <Card className="space-y-3 p-4">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </Card>
      ) : shown.length === 0 ? (
        <EmptyState icon={Inbox} title="No requests waiting">
          New pickups, swaps, time card corrections and time off show up here, and on your phone as notifications you can approve.
        </EmptyState>
      ) : (
        <Card className="max-w-row gap-0 overflow-hidden py-0">
          <div className="text-muted-foreground flex items-center gap-stack border-b px-4 py-2 text-xs">
            <Checkbox checked={allTicked} onChange={tickAll} disabled={!selectable.length} aria-label="Tick every row without warnings" />
            <span>{allTicked ? "All ticked" : "Tick all"}{selectable.length < shown.length ? " (rows with warnings are left out)" : ""}</span>
          </div>
          <ul aria-label="Waiting for approval" className="divide-y">
            {rows.map(({ item, leaving }) => (
              <li
                key={item.key}
                className={cn(leaving ? "collapse-out" : keyRow === item.key && "ring-ring ring-2 ring-inset")}
                aria-hidden={leaving || undefined}
                inert={leaving || undefined}
                aria-current={!leaving && keyRow === item.key ? "true" : undefined}
              >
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

      {snoozedItems.length > 0 && <SnoozedList rows={snoozedItems} />}

      {chosen.length > 0 && (
        <div className="bg-card/95 supports-[backdrop-filter]:bg-card/85 fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-tabbar border-t px-4 py-2.5 backdrop-blur md:sticky md:bottom-4 md:max-w-row md:rounded-card md:border md:shadow-sm">
          <div className="mx-auto flex max-w-page items-center justify-between gap-stack">
            <span className="text-sm">
              {chosen.length} ticked
            </span>
            <div className="flex gap-stack">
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
        "inline-flex h-9 shrink-0 items-center gap-inner rounded-pill border px-3 text-sm",
        active ? "border-primary bg-primary/10 text-link font-medium" : "text-muted-foreground hover:bg-accent",
      )}
    >
      {label}
      <span className={cn("rounded-pill px-1.5 text-xs tabular-nums", active ? "bg-primary/15" : "bg-muted")}>{count}</span>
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
    <div className={cn("flex flex-col gap-stack px-4 py-3 sm:flex-row sm:items-center sm:gap-group", ticked && "selected")}>
      <div className="flex min-w-0 flex-1 gap-stack">
        <Checkbox className="mt-1" checked={ticked} onChange={onTick} aria-label={`Tick ${item.who}: ${item.what}`} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-stack gap-y-inner">
            <span className="text-sm">
              <span className="font-medium">{item.who}</span> {item.what}
            </span>
            <Badge variant="outline" className="text-xs">
              {APPROVAL_KIND_LABEL[item.kind]}
            </Badge>
            {item.flag && <Badge variant={item.kind === "call_out" ? "destructive" : "warning"}>{item.flag}</Badge>}
            <ChangedMark id={item.id} />
          </div>
          <div className="text-sm">{item.when}</div>
          {item.detail && <div className="text-muted-foreground text-xs">{item.detail}</div>}
          <div className="mt-0.5 text-xs">{item.outcome}</div>
          <ShiftWarnings warnings={item.warnings} className="mt-1" />
          <div className="text-muted-foreground mt-0.5 text-xs">
            {item.kind !== "time_card" && item.kind !== "overtime" && <>Asked {timeAgo(item.createdAt)} · </>}
            <Link to={item.link} className="hover:text-foreground underline underline-offset-2">
              Open {APPROVAL_KIND_LABEL[item.kind].toLowerCase()}
            </Link>
            {item.fileUrl && (
              <>
                {" · "}
                <a href={item.fileUrl} target="_blank" rel="noreferrer" className="hover:text-foreground underline underline-offset-2">
                  View document
                </a>
              </>
            )}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-stack pl-7 sm:pl-0">
        <SnoozeButton target={{ itemType: item.kind, itemId: item.id, title: `${item.who} ${item.what}`.slice(0, 160), link: "/approvals" }} />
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
    <div className={cn("flex items-center justify-between gap-stack px-4 py-3 text-sm", approve ? "bg-success/10" : "bg-destructive/5")} role="status">
      <span>
        {approve ? (item.approveLabel === "OK" ? "OK'ing" : "Approving") : "Declining"} <span className="font-medium">{item.who}</span>…
      </span>
      <Button size="sm" variant="outline" onClick={onUndo}>
        <Undo2 /> Undo
      </Button>
    </div>
  );
}

/** Snoozed requests (EVE9): out of the list until they come back; Wake now returns one at once. */
function SnoozedList({ rows }: { rows: { item: ApprovalItem; snooze: SnoozeView }[] }) {
  return (
    <details className="max-w-row">
      <summary className="text-muted-foreground cursor-pointer text-sm">Snoozed ({rows.length})</summary>
      <ul className="mt-2 divide-y rounded-card border" aria-label="Snoozed requests">
        {rows.map(({ item, snooze }) => (
          <li key={item.key} className="flex flex-col gap-inner px-4 py-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm">
              <span className="font-medium">{item.who}</span> {item.what} · <span className="text-muted-foreground">{item.when}</span>
            </span>
            <SnoozedNote snooze={snooze} />
          </li>
        ))}
      </ul>
    </details>
  );
}
