/**
 * Command palette and global search (ADM3, ADM4, workstream 8, flag "admin_search"). Cmd-K / Ctrl-K
 * (or the Search button) opens one box: jump to any page, find any scribe, provider, site, shift or
 * task, and run a few actions (View as, Cover while I'm away, and the plain-English command bar).
 * Keyboard: arrows move, Enter runs, Esc closes. Built as an ARIA combobox with a listbox.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { ArrowRight, Building2, CalendarDays, CheckSquare, Eye, Search, Stethoscope, UserRoundCog, Users, type LucideIcon } from "lucide-react";
import { matchRank, seesAllDivisions, type SearchHit, type SearchKind } from "@scribe-ops/shared";
import { Dialog, isDialogOpen } from "@/components/ui/dialog";
import { useMe } from "@/lib/auth";
import { useFlag } from "@/lib/flags";
import { cn } from "@/lib/utils";
import { navFor } from "@/routes/nav";
import { searchRoster, startViewAs, useViewAsTargets } from "./api";
import { CoverDialog } from "./cover-when-away";

/** Other features add palette actions here (e.g. the command bar). */
export interface PaletteExtra {
  id: string;
  /** A function gets the typed query, e.g. to quote it. */
  label: string | ((q: string) => string);
  icon: LucideIcon;
  /** Shown only when this returns true for the current query. */
  when?: (q: string) => boolean;
  run: (q: string) => void;
}

interface Item {
  id: string;
  group: string;
  label: string;
  detail?: string | null;
  icon: LucideIcon;
  run: () => void;
}

const KIND_ICON: Record<SearchKind, LucideIcon> = { scribe: Users, provider: Stethoscope, site: Building2, shift: CalendarDays, task: CheckSquare };
const KIND_GROUP: Record<SearchKind, string> = { scribe: "Scribes", provider: "Providers", site: "Sites", shift: "Upcoming shifts", task: "Tasks" };

/** Opens on Cmd-K / Ctrl-K anywhere in the admin app. */
export function useCommandPaletteShortcut(open: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      // CMP4: one overlay at a time; Ctrl K does nothing while another dialog is open.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !isDialogOpen(document.querySelector("[data-command-palette]"))) {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, enabled]);
}

export function CommandPalette({ open, onOpenChange, extras = [] }: { open: boolean; onOpenChange: (o: boolean) => void; extras?: PaletteExtra[] }) {
  const me = useMe();
  const navigate = useNavigate();
  const viewAsOn = useFlag("view_as") && seesAllDivisions(me.role);
  const coverOn = useFlag("cover_when_away");
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"main" | "view-as">("main");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);
  const [cover, setCover] = useState(false);
  const targets = useViewAsTargets(open && mode === "view-as");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (open) {
      setQ("");
      setMode("main");
      setHits([]);
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  // Search as you type, after a short pause.
  useEffect(() => {
    if (mode !== "main" || q.trim().length < 2) {
      setHits([]);
      return;
    }
    let live = true;
    setSearching(true);
    const t = setTimeout(() => {
      searchRoster(q.trim())
        .then((r) => live && setHits(r.hits))
        .catch(() => live && setHits([]))
        .finally(() => live && setSearching(false));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, mode]);

  const close = () => onOpenChange(false);
  const go = (to: string) => {
    close();
    navigate(to);
  };

  const items = useMemo<Item[]>(() => {
    if (mode === "view-as") {
      return (targets.data ?? [])
        .filter((t) => !q.trim() || matchRank(t.name, q) !== null)
        .map((t) => ({ id: `va-${t.userId}`, group: "View Roster as", label: t.name, detail: t.roleLabel, icon: Eye, run: () => void startViewAs(t.userId) }));
    }
    const { groups, settings } = navFor(me.permissions);
    const pages = [...groups.flatMap((g) => g.items), ...(settings ? [settings] : [])];
    const query = q.trim();
    const pageItems = pages
      .filter((p) => !query || matchRank(p.label, query) !== null)
      .map((p) => ({ id: `page-${p.to}`, group: "Go to", label: p.label, icon: p.icon, run: () => go(p.to) }));
    const actions: Item[] = [
      ...extras.filter((x) => !x.when || x.when(query)).map((x) => ({ id: x.id, group: "Actions", label: typeof x.label === "function" ? x.label(query) : x.label, icon: x.icon, run: () => (close(), x.run(query)) })),
      ...(viewAsOn ? [{ id: "view-as", group: "Actions", label: "View Roster as someone else…", icon: Eye, run: () => (setMode("view-as"), setQ(""), setActive(0)) }] : []),
      ...(coverOn ? [{ id: "cover", group: "Actions", label: "Cover while I'm away…", icon: UserRoundCog, run: () => (close(), setCover(true)) }] : []),
    ].filter((a) => !query || a.id.startsWith("ai") || matchRank(a.label, query) !== null);
    const found = hits.map((h) => ({ id: `${h.kind}-${h.id}`, group: KIND_GROUP[h.kind], label: h.title, detail: h.detail, icon: KIND_ICON[h.kind], run: () => go(h.href) }));
    // With a query, results first; without one, pages first.
    return query ? [...actions.filter((a) => a.id.startsWith("ai")), ...found, ...pageItems.slice(0, 5), ...actions.filter((a) => !a.id.startsWith("ai"))] : [...pageItems, ...actions];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, targets.data, q, hits, me.permissions, extras, viewAsOn, coverOn]);

  useEffect(() => setActive(0), [items.length, mode]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      items[active]?.run();
    } else if (e.key === "Backspace" && !q && mode !== "main") {
      setMode("main");
    }
  };

  let lastGroup = "";
  const rows: ReactNode[] = [];
  items.forEach((it, i) => {
    if (it.group !== lastGroup) {
      lastGroup = it.group;
      rows.push(
        <li key={`g-${it.group}`} role="presentation" className="text-muted-foreground px-3 pt-3 pb-1 text-xs font-medium">
          {it.group}
        </li>,
      );
    }
    rows.push(
      <li
        key={it.id}
        id={`cmdk-${i}`}
        data-index={i}
        role="option"
        aria-selected={i === active}
        onMouseMove={() => setActive(i)}
        onClick={() => it.run()}
        className={cn("flex cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-sm", i === active && "bg-accent")}
      >
        <it.icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{it.label}</span>
        {it.detail && <span className="text-muted-foreground max-w-[45%] truncate text-xs">{it.detail}</span>}
        {i === active && <ArrowRight className="text-muted-foreground size-3.5" aria-hidden />}
      </li>,
    );
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} dirty={false} data-command-palette aria-label="Search and commands" className="sm:mt-[12vh] sm:mb-auto sm:max-w-xl">
        <div className="-m-1 grid gap-2">
          <div className="flex items-center gap-2 border-b pr-8 pb-2">
            <Search className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <input
              ref={inputRef}
              role="combobox"
              aria-expanded
              aria-controls="cmdk-list"
              aria-activedescendant={items[active] ? `cmdk-${active}` : undefined}
              aria-label={mode === "view-as" ? "Find a person to view as" : "Search Roster or type a command"}
              placeholder={mode === "view-as" ? "Who do you want to view as?" : "Search scribes, providers, sites, shifts… or type a command"}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKeyDown}
              className="placeholder:text-muted-foreground h-9 flex-1 bg-transparent text-sm outline-none"
            />
            {searching && <span className="text-muted-foreground text-xs" role="status">Searching…</span>}
          </div>
          <ul id="cmdk-list" ref={listRef} role="listbox" aria-label="Results" className="max-h-[55svh] overflow-y-auto">
            {rows.length ? rows : <li className="text-muted-foreground px-3 py-6 text-center text-sm">{mode === "view-as" && targets.isPending ? "Loading…" : "Nothing found."}</li>}
          </ul>
          <p className="text-muted-foreground border-t pt-2 text-xs">
            <kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>Enter</kbd> to open · <kbd>Esc</kbd> to close
          </p>
        </div>
      </Dialog>
      <CoverDialog open={cover} onOpenChange={setCover} />
    </>
  );
}

/** The sidebar's search button. */
export function SearchButton({ onClick }: { onClick: () => void }) {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 mb-2 flex h-8 w-full items-center gap-2 rounded-md border px-2.5 text-sm outline-none focus-visible:ring-[3px]"
    >
      <Search className="size-4" aria-hidden />
      <span className="flex-1 text-left">Search</span>
      <kbd className="text-xs">{mac ? "⌘K" : "Ctrl K"}</kbd>
    </button>
  );
}

