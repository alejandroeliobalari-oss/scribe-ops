/**
 * Command bar (ADM3, ADM4; W3 round 3): the one place to find, go and ask (SHL7). Cmd-K / Ctrl-K,
 * "/" or the Search button opens one box that:
 * - opens with the places you visited last (NAV7), then every page;
 * - finds any scribe, provider, site, shift or task, with the matched letters marked (SHL9);
 * - jumps to a chat by name, messages anyone, and finds chat messages (docs/adr/0062): the newest
 *   few here, the words marked, with "See all message results" for the full search in Chat;
 * - offers actions on what it found: "Add shift for Sam", "Message Sam" (SHL9);
 * - asks Roster a question and shows the answer right here (SHL7, the same engine as Today's Ask);
 * - adds a task from anywhere (FLO7), pins the current page (SHL6), switches the theme, View as,
 *   Cover while I'm away and the plain-English command bar (palette extras).
 * Keyboard: arrows move, Enter runs, Esc closes. On touch screens rows are 48px and the keyboard
 * hints are hidden (SHL8). Built as an ARIA combobox with a listbox.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  ArrowRight, Building2, CalendarDays, CalendarPlus, CheckSquare, Clock, Eye, Hash, Megaphone, MessageCircle, MessagesSquare, TextSearch, MessageCircleQuestion, MessageSquareWarning, Moon, Pin, PinOff, Plus, Search, Settings, Stethoscope, Sun, UserRoundCog, Users, type LucideIcon,
} from "lucide-react";
import { dateFormat, matchRank, normalizeSearch, type AskAnswer, type SearchHit, type SearchKind } from "@scribe-ops/shared";
import { Dialog, isDialogOpen } from "@/components/ui/dialog";
import { useToast } from "@/components/toast";
import { useAsk, useMentionable } from "@/features/manager-ai/api";
import { ApiError, post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useWords, type WordForms } from "@/lib/words";
import { useFlag } from "@/lib/flags";
import { isDark, setTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { commandInput, kbd, menuItem, menuLabel, secondaryButton, typeLabel } from "@/components/ui/pro";
import { navFor, navItemFor, navPages } from "@/routes/nav";
import { isRecordPinned, recordKey, togglePinned, togglePinnedRecord, useCurrentRecord, useNavPrefs } from "@/layouts/nav-prefs";
import { openShell } from "@/layouts/shell-events";
import { RECORD_ICON, RECORD_KIND_LABEL } from "@/features/ease/records";
import { SETTINGS_INDEX, canSeeSettingsPage, searchSettings, settingsHref } from "@/features/settings/settings-index";
import { searchRoster, startViewAs, useViewAsTargets } from "./api";
import { typeOrder } from "./user-type-switcher";
import { CoverDialog } from "./cover-when-away";
import { useChannels } from "@/features/chat/api";
import { hitHref, hitPlace, searchable, Snippet, useChatSearch } from "@/features/chat/search";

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
  /** Letters of the label to mark as matching the query (SHL9). */
  mark?: boolean;
  detail?: string | null;
  /** A second line: a found message's words, matches marked (docs/adr/0062). */
  snippet?: string;
  icon: LucideIcon;
  run: () => void;
}

const KIND_ICON: Record<SearchKind, LucideIcon> = { scribe: Users, provider: Stethoscope, site: Building2, shift: CalendarDays, task: CheckSquare };
/** Result groups, in the company's words (docs/adr/0066). */
const kindGroup = (w: WordForms): Record<SearchKind, string> => ({ scribe: w.Workers, provider: w.Providers, site: w.Places, shift: "Upcoming shifts", task: "Tasks" });

/** A query that reads like a question for Ask Roster rather than a name to find. */
export const looksLikeQuestion = (q: string) => {
  const t = q.trim();
  return t.length >= 8 && t.includes(" ") && (/\?$/.test(t) || /^(who|what|when|where|which|how|is|are|any|show|list|does|do|did)\b/i.test(t));
};

/**
 * The parts of `text` that match `q`, for marking (SHL9): the first place the whole query appears,
 * ignoring case and accents, else nothing. Returned as [before, match, after] pieces.
 */
export function matchParts(text: string, q: string): [string, string, string] | null {
  const query = normalizeSearch(q);
  if (!query) return null;
  // Normalizing can change lengths (é → e + accent), so search a per-character normalized copy.
  const chars = [...text];
  const flat = chars.map((c) => normalizeSearch(c) || c.toLowerCase());
  for (let i = 0; i < chars.length; i++) {
    let j = i;
    let k = 0;
    while (j < chars.length && k < query.length) {
      const f = flat[j]!;
      if (!query.startsWith(f, k) || !f) break;
      k += f.length;
      j++;
    }
    if (k >= query.length) return [chars.slice(0, i).join(""), chars.slice(i, j).join(""), chars.slice(j).join("")];
  }
  return null;
}

function Marked({ text, q }: { text: string; q: string }) {
  const parts = matchParts(text, q);
  if (!parts) return <>{text}</>;
  return (
    <>
      {parts[0]}
      <mark className="text-foreground bg-transparent font-semibold underline decoration-brand/60 underline-offset-2">{parts[1]}</mark>
      {parts[2]}
    </>
  );
}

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

const coarse = () => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;

export function CommandPalette({
  open,
  onOpenChange,
  extras = [],
  mode: startMode = "main",
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  extras?: PaletteExtra[];
  /** Open straight into "View as" (from the account menu). */
  mode?: "main" | "view-as";
}) {
  const me = useMe();
  const words = useWords();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const prefs = useNavPrefs();
  const viewAsOn = !!me.userSwitcher;
  const coverOn = useFlag("cover_when_away");
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"main" | "view-as">("main");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);
  const [cover, setCover] = useState(false);
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const ask = useAsk();
  const people = useMentionable(open);
  const chatOn = useFlag("chat");
  const chats = useChannels(open && chatOn);
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSettled(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);
  const chatHits = useChatSearch(settled, open && chatOn && mode === "main" && !looksLikeQuestion(settled));
  const targets = useViewAsTargets(open && mode === "view-as");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const touch = coarse();

  useEffect(() => {
    if (open) {
      setQ("");
      setMode(startMode);
      setHits([]);
      setActive(0);
      setAnswer(null);
      ask.reset();
      setTimeout(() => inputRef.current?.focus(), 0);
    }
    // Only when opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const { groups, settings } = navFor(me.permissions, me.flags ?? {}, words.words, !!me.noClients);
  const pages = navPages(groups, settings);
  const here = navItemFor(location.pathname, location.search, pages);
  const current = useCurrentRecord();

  const runAsk = (question: string) => {
    setAnswer(null);
    ask.mutate(question, {
      onSuccess: (a) => setAnswer(a),
      onError: (e) => {
        const b = e instanceof ApiError ? (e.body as { message?: string } | null) : null;
        toast(b?.message ?? "Roster couldn't answer that. Try asking another way.", "error");
      },
    });
  };

  const addTask = (title: string) => {
    close();
    post("/api/tasks", { title })
      .then(() => toast(`Task added: ${title}.`, { action: { label: "View", onClick: () => navigate("/tasks") } }))
      .catch((e: unknown) => {
        const b = e instanceof ApiError ? (e.body as { message?: string } | null) : null;
        toast(b?.message ?? "Couldn't add the task. Try again.", "error");
      });
  };

  const items = useMemo<Item[]>(() => {
    if (mode === "view-as") {
      return (targets.data ?? [])
        .filter((t) => !t.you && (!q.trim() || matchRank(t.name, q) !== null))
        .sort((a, b) => typeOrder(a.role) - typeOrder(b.role))
        .map((t) => ({ id: `va-${t.userId}`, group: t.roleLabel, label: t.name, mark: true, icon: Eye, run: () => void startViewAs(t.userId, t.role) }));
    }
    const query = q.trim();
    const pageItems: Item[] = pages
      .filter((p) => !query || matchRank(p.label, query) !== null)
      .map((p) => ({ id: `page-${p.id}`, group: "Go to", label: p.label, mark: true, icon: p.icon, run: () => go(p.to + (p.to.includes("?") ? "" : (prefs.filters[p.to] ?? ""))) }));

    // EVE4: the last 10 scribes, providers, shifts and clients opened; then NAV7's last pages.
    const recordItems: Item[] = query
      ? []
      : prefs.records
          .filter((r) => !current || recordKey(r) !== recordKey(current))
          .map((r) => ({ id: `rec-${recordKey(r)}`, group: "Recent", label: r.title, detail: RECORD_KIND_LABEL[r.kind], icon: RECORD_ICON[r.kind], run: () => go(r.to) }));
    const recent: Item[] = query
      ? []
      : [
          ...recordItems,
          ...prefs.recents
            .filter((r) => r.to !== location.pathname && !/^\/scribes\/./.test(r.to))
            .slice(0, recordItems.length ? 3 : 5)
            .map((r) => ({ id: `recent-${r.to}`, group: "Recent pages", label: r.title, detail: pages.find((p) => r.to !== p.to && r.to.startsWith(`${p.to}/`))?.label ?? null, icon: Clock, run: () => go(r.to) })),
        ];

    // EVE6: settings by name, from any page; opens the page and marks the setting.
    const settingItems: Item[] =
      query.length >= 2
        ? searchSettings(
            SETTINGS_INDEX.filter((p) => canSeeSettingsPage(p, me.permissions)),
            query,
            4,
          ).map((h) => ({ id: `set-${h.page.id}-${h.term ?? ""}`, group: "Settings", label: h.term ?? `${h.page.label} settings`, mark: true, detail: h.term ? `Settings, ${h.page.label}` : null, icon: Settings, run: () => go(settingsHref(h.page.id, h.term)) }))
        : [];

    // SHL9: actions on what was found.
    const found: Item[] = [];
    for (const h of hits) {
      found.push({ id: `${h.kind}-${h.id}`, group: kindGroup(words)[h.kind], label: h.title, mark: true, detail: h.detail, icon: KIND_ICON[h.kind], run: () => go(h.href) });
    }
    const hitActions: Item[] = [];
    const scribes = hits.filter((h) => h.kind === "scribe").slice(0, 2);
    for (const s of scribes) {
      const first = s.title.split(" ")[0];
      hitActions.push({ id: `add-${s.id}`, group: "Actions", label: `Add shift for ${s.title}`, icon: CalendarPlus, run: () => go(`/?new=1&scribe=${encodeURIComponent(s.id)}`) });
      const person = people.data?.find((p) => normalizeSearch(p.name) === normalizeSearch(s.title));
      if (person && person.userId !== me.userId) hitActions.push({ id: `dm-${s.id}`, group: "Actions", label: `Message ${first}`, icon: MessageCircle, run: () => go(`/chat?dm=${encodeURIComponent(person.userId)}`) });
    }
    // Anyone else I can message (chiefs, managers), not only scribes found above.
    if (query.length >= 2) {
      const named = new Set(scribes.map((s) => normalizeSearch(s.title)));
      for (const p of (people.data ?? []).filter((p) => p.userId !== me.userId && !named.has(normalizeSearch(p.name)) && matchRank(p.name, query) !== null).slice(0, 3)) {
        hitActions.push({ id: `dm-u-${p.userId}`, group: "Actions", label: `Message ${p.name}`, mark: true, icon: MessageCircle, run: () => go(`/chat?dm=${encodeURIComponent(p.userId)}`) });
      }
    }
    const provider = hits.find((h) => h.kind === "provider");
    if (provider) hitActions.push({ id: `add-p-${provider.id}`, group: "Actions", label: `Add shift with ${provider.title}`, icon: CalendarPlus, run: () => go(`/?new=1&provider=${encodeURIComponent(provider.id)}`) });

    // Chats by name (docs/adr/0062): "#main" or "main" jumps straight in.
    const chatName = query.replace(/^#/, "");
    const chatItems: Item[] =
      chatOn && chatName
        ? (chats.data ?? [])
            .map((c) => ({ c, r: matchRank(c.name, chatName) }))
            .filter((x) => x.r !== null)
            .sort((a, b) => a.r! - b.r! || b.c.unread - a.c.unread)
            .slice(0, 4)
            .map(({ c }) => ({
              id: `chat-${c.id}`,
              group: "Chats",
              label: c.kind === "direct" ? c.name : `#${c.name}`,
              mark: true,
              detail: c.unread ? `${c.unread >= 99 ? "99+" : c.unread} unread` : c.kind === "direct" ? "Direct message" : null,
              icon: c.kind === "direct" ? MessageCircle : c.kind === "announcements" ? Megaphone : c.kind === "everyone" ? MessagesSquare : Hash,
              run: () => go(`/chat/${c.id}`),
            }))
        : [];
    const results = chatHits.data && chatHits.data.q === settled && settled === query ? chatHits.data : null;
    const messageItems: Item[] =
      chatOn && query && searchable(query) && !looksLikeQuestion(query)
        ? [
            ...(results?.hits ?? []).slice(0, 4).map((h) => ({
              id: `msg-${h.messageId}`,
              group: "Messages",
              label: `${h.authorName} in ${hitPlace(h)}`,
              snippet: h.snippet,
              detail: new Date(h.createdAt).toDateString() === new Date().toDateString() ? "Today" : dateFormat("en-US", { month: "short", day: "numeric" }).format(new Date(h.createdAt)),
              icon: MessageCircle,
              run: () => go(hitHref(h, query)),
            })),
            {
              id: "msg-all",
              group: "Messages",
              label: results && results.hits.length > 4 ? `See all message results for “${query}”` : `Search messages for “${query}”`,
              icon: TextSearch,
              run: () => go(`/chat?q=${encodeURIComponent(query)}`),
            },
          ]
        : [];

    const typed: Item[] = [];
    if (query && looksLikeQuestion(query)) {
      typed.push({ id: "ask", group: "Ask Roster", label: `Ask Roster: “${query}”`, icon: MessageCircleQuestion, run: () => runAsk(query) });
    }
    const extraItems: Item[] = extras
      .filter((x) => !x.when || x.when(query))
      .map((x) => ({ id: x.id, group: "Actions", label: typeof x.label === "function" ? x.label(query) : x.label, icon: x.icon, run: () => (close(), x.run(query)) }));

    const general: Item[] = [
      ...(query.length >= 3 ? [{ id: "task", group: "Actions", label: `New task: “${query}”`, icon: Plus, run: () => addTask(query) }] : []),
      ...(here
        ? [
            {
              id: "pin",
              group: "Actions",
              label: prefs.pinned.includes(here.id) ? `Unpin ${here.label} from the menu` : `Pin ${here.label} to the top of the menu`,
              icon: prefs.pinned.includes(here.id) ? PinOff : Pin,
              run: () => (close(), togglePinned(here.id)),
            },
          ]
        : []),
      ...(current
        ? [
            {
              id: "pin-record",
              group: "Actions",
              label: isRecordPinned(prefs, current) ? `Unpin ${current.title} from the menu` : `Pin ${current.title} to the top of the menu`,
              icon: isRecordPinned(prefs, current) ? PinOff : Pin,
              run: () => (close(), togglePinnedRecord(current)),
            },
          ]
        : []),
      { id: "report", group: "Actions", label: "Report a problem or idea", icon: MessageSquareWarning, run: () => (close(), setTimeout(() => openShell("report-problem"), 0)) },
      { id: "theme", group: "Actions", label: isDark() ? "Switch to the light theme" : "Switch to the dark theme", icon: isDark() ? Sun : Moon, run: () => (close(), setTheme(isDark() ? "light" : "dark")) },
      ...(viewAsOn ? [{ id: "view-as", group: "Actions", label: "View Roster as someone else…", icon: Eye, run: () => (setMode("view-as"), setQ(""), setActive(0)) }] : []),
      ...(coverOn ? [{ id: "cover", group: "Actions", label: "Cover while I'm away…", icon: UserRoundCog, run: () => (close(), setCover(true)) }] : []),
    ].filter((a) => !query || a.id === "task" || matchRank(a.label, query) !== null);

    // A question first; then what was found and what to do with it; then pages; then everything else.
    return query
      ? [...typed, ...extraItems.filter((a) => a.id.startsWith("ai")), ...chatItems, ...found, ...hitActions, ...messageItems, ...pageItems.slice(0, 5), ...settingItems, ...general, ...extraItems.filter((a) => !a.id.startsWith("ai"))]
      : [...recent, ...pageItems, ...general, ...extraItems];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, targets.data, q, hits, me.permissions, extras, viewAsOn, coverOn, prefs, people.data, location.pathname, here, current, chats.data, chatHits.data, settled, chatOn, words]);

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
        <li key={`g-${it.group}`} role="presentation" className={cn(menuLabel, "px-3 pt-3")}>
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
        className={cn(menuItem, "min-h-9 cursor-pointer gap-stack rounded-control px-3 pointer-coarse:min-h-12", i === active && "bg-neutral-900/5 dark:bg-neutral-100/5")}
      >
        <it.icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
        {it.snippet ? (
          <span className="min-w-0 flex-1 py-1.5">
            <span className="block truncate">{it.label}</span>
            <Snippet text={it.snippet} className="text-muted-foreground line-clamp-2 text-xs break-words" />
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate">{it.mark && q.trim() ? <Marked text={it.label} q={q} /> : it.label}</span>
        )}
        {it.detail && <span className="text-muted-foreground max-w-[45%] truncate text-xs">{it.detail}</span>}
        {i === active && !touch && <ArrowRight className="text-muted-foreground size-3.5" aria-hidden />}
      </li>,
    );
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} dirty={false} data-command-palette aria-label="Search and commands" className="sm:mt-[12vh] sm:mb-auto sm:max-w-xl">
        <div className="-m-1 grid gap-stack">
          <div className="flex items-center gap-stack border-b pr-8 pb-2">
            <Search className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <input
              ref={inputRef}
              role="combobox"
              aria-expanded
              aria-controls="cmdk-list"
              aria-activedescendant={items[active] ? `cmdk-${active}` : undefined}
              aria-label={mode === "view-as" ? "Find a person to view as" : "Search Roster, go to a page or ask a question"}
              placeholder={mode === "view-as" ? "Who do you want to view as?" : touch ? "Search or ask" : "Search people, chats, messages and shifts, or ask"}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setAnswer(null);
              }}
              onKeyDown={onKeyDown}
              enterKeyHint="go"
              className={cn(commandInput, "h-9 text-base sm:text-[14px]/[16px]")}
            />
            {(searching || chatHits.isFetching) && (
              <span className="text-muted-foreground text-xs" role="status">
                Searching…
              </span>
            )}
          </div>
          {(ask.isPending || answer) && (
            <section aria-live="polite" aria-label="Answer" className="bg-muted/60 space-y-2 rounded-card p-3 text-sm">
              {ask.isPending ? (
                <p className="text-muted-foreground">Working it out…</p>
              ) : (
                answer && (
                  <>
                    {answer.heading && <p className="text-muted-foreground text-xs font-medium">{answer.heading}</p>}
                    <p>{answer.answer}</p>
                    {answer.rows.length > 0 && (
                      <ul className="divide-y">
                        {answer.rows.slice(0, 6).map((r) => (
                          <li key={r.id} className="py-1.5">
                            {r.link ? (
                              <Link to={r.link} onClick={close} className="text-link font-medium">
                                {r.title}
                              </Link>
                            ) : (
                              <span className="font-medium">{r.title}</span>
                            )}
                            {r.detail && <span className="text-muted-foreground"> · {r.detail}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                    {answer.more + Math.max(0, answer.rows.length - 6) > 0 && (
                      <p className="text-muted-foreground text-xs">and {answer.more + Math.max(0, answer.rows.length - 6)} more</p>
                    )}
                  </>
                )
              )}
            </section>
          )}
          <ul id="cmdk-list" ref={listRef} role="listbox" aria-label="Results" className="max-h-[55svh] overflow-y-auto">
            {rows.length ? (
              rows
            ) : (
              <li className="text-muted-foreground px-3 py-6 text-center text-sm">{mode === "view-as" && targets.isPending ? "Loading…" : "Nothing found."}</li>
            )}
          </ul>
          {!touch && (
            <p className="text-muted-foreground border-t pt-2 text-xs">
              <kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>Enter</kbd> to open · <kbd>Esc</kbd> to close · <kbd>?</kbd> for all shortcuts
            </p>
          )}
        </div>
      </Dialog>
      <CoverDialog open={cover} onOpenChange={setCover} />
    </>
  );
}

/** The sidebar's search button (NAV6): says what it does and how to open it from the keyboard. */
export function SearchButton({ onClick }: { onClick: () => void }) {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <button
      type="button"
      onClick={onClick}
      title="Search or ask"
      className={cn(secondaryButton, typeLabel, "text-neutral-900/66 dark:text-neutral-100/66 h-8 w-full justify-start gap-stack whitespace-nowrap rounded-control px-2.5 md:max-lg:size-10 md:max-lg:justify-center md:max-lg:border-0 md:max-lg:shadow-none md:max-lg:px-0")}
    >
      <Search className="size-4" aria-hidden />
      <span className="flex-1 text-left md:max-lg:sr-only">Search or ask…</span>
      <kbd className={cn(kbd, "md:max-lg:hidden")}>{mac ? "⌘K" : "Ctrl K"}</kbd>
    </button>
  );
}
