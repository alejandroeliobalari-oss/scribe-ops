/**
 * What changed since I last looked (EVE3, docs/adr/0044). Calendar, Coverage, Tasks, Open shifts
 * and Approvals each ask once per visit; the answer lists other people's changes since your last
 * visit, and the ids to mark on rows and chips. The browser tab keeps the "since" for an hour, so
 * a reload keeps the same marks.
 */
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ChevronDown, Sparkles } from "lucide-react";
import { changesLine, type ChangesView, type SeenPage } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { timeAgo } from "@/components/assistant/api";
import { post } from "@/lib/api";
import { cn } from "@/lib/utils";

const TAB_KEY = (page: SeenPage) => `roster.seen.${page}`;
/** A tab reuses its "since" for this long (reloads, quick back and forth). */
const TAB_HOLD_MS = 60 * 60_000;

function tabSince(page: SeenPage): string | null {
  try {
    const raw = sessionStorage.getItem(TAB_KEY(page));
    if (!raw) return null;
    const v = JSON.parse(raw) as { since: string | null; at: number };
    return Date.now() - v.at < TAB_HOLD_MS ? v.since : null;
  } catch {
    return null;
  }
}

/** Asks once per page visit; stores the "since" it used for this tab. */
export function useChangesSince(page: SeenPage, enabled = true) {
  const [held] = useState(() => tabSince(page));
  return useQuery({
    queryKey: ["seen", page],
    queryFn: async () => {
      const v = await post<ChangesView>(`/api/follow-up/seen/${page}`, held ? { since: held } : {});
      try {
        sessionStorage.setItem(TAB_KEY(page), JSON.stringify({ since: v.since, at: held ? (JSON.parse(sessionStorage.getItem(TAB_KEY(page)) ?? "{}").at ?? Date.now()) : Date.now() }));
      } catch {
        /* private mode */
      }
      return v;
    },
    enabled,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

const ChangedCtx = createContext<{ ids: Set<string>; view: ChangesView | null }>({ ids: new Set(), view: null });

/**
 * Wrap a page: rows below it read the changed ids, so <ChangedMark id=… /> needs no props
 * drilling, and <ChangesSince /> shows the line wherever the page puts it (under its header).
 */
export function ChangedProvider({ page, children, enabled = true }: { page: SeenPage; children: React.ReactNode; enabled?: boolean }) {
  const q = useChangesSince(page, enabled);
  const value = useMemo(() => ({ ids: new Set(q.data?.changedIds ?? []), view: q.data ?? null }), [q.data]);
  return <ChangedCtx.Provider value={value}>{children}</ChangedCtx.Provider>;
}

export const useChangedIds = () => useContext(ChangedCtx).ids;

/** The "N changes since you last looked" line for the page around it. */
export function ChangesSince() {
  const { view } = useContext(ChangedCtx);
  return view ? <ChangesBanner view={view} /> : null;
}

/** A small "Changed" chip on a row or shift chip changed since your last visit. */
export function ChangedMark({ id, ids, className }: { id?: string | null; ids?: (string | null | undefined)[]; className?: string }) {
  const changed = useChangedIds();
  const hit = [id, ...(ids ?? [])].some((x) => !!x && changed.has(x));
  if (!hit) return null;
  return (
    <Badge variant="outline" className={cn("border-primary text-primary gap-1 px-1.5 py-0 text-xs", className)} title="Changed since you last looked">
      <Sparkles className="size-3" aria-hidden />
      <span>Changed</span>
    </Badge>
  );
}

/** "3 changes since you last looked 2 hours ago" and a jump list. Hidden on a first visit or with nothing new. */
export function ChangesBanner({ view }: { view: ChangesView }) {
  const [open, setOpen] = useState(false);
  const [, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  if (!view.since || !view.count) return null;
  const raw = timeAgo(view.since);
  const ago = raw.endsWith("ago") || raw === "just now" ? raw : `on ${raw}`;
  return (
    <section aria-label="Changes since you last looked" className="border-primary/40 bg-primary/5 rounded-md border px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-stack">
        <Sparkles className="text-primary size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">{changesLine(view.count, ago)}</p>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide" : "Show"} <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
        </Button>
      </div>
      {open && (
        <ul className="mt-2 space-y-1">
          {view.items.map((c) => (
            <li key={c.id} className="flex flex-wrap items-baseline gap-x-2">
              <Link to={c.link} className="text-primary underline-offset-2 hover:underline">
                {c.summary}
                {c.subject ? `: ${c.subject}` : ""}
              </Link>
              <span className="text-muted-foreground text-xs">
                {c.actorName} · {timeAgo(c.at)}
              </span>
            </li>
          ))}
          {view.count > view.items.length && <li className="text-muted-foreground text-xs">…and {view.count - view.items.length} more. See Activity for all of them.</li>}
        </ul>
      )}
    </section>
  );
}
