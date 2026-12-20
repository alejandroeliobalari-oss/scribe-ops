/**
 * The chat list's quick filters (B4, hybrid look): chips over the list, All and Unread with
 * counts, and a "Find a chat or person" box that narrows the list by name as you type.
 *
 * Built from the kit's pill ToggleGroup and Input (React Bits Pro chip styles, docs/adr/0054);
 * nothing new to style. Mentions and Threads chips join FILTERS when threads and mention counts
 * arrive (B1): give each a test on ChatChannelView and a label.
 */
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { ChatChannelView } from "@scribe-ops/shared";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TabsCount } from "@/components/ui/tabs";
import { useT } from "@/lib/i18n";

interface Filter {
  id: string;
  label: string;
  test: (c: ChatChannelView) => boolean;
  /** Show how many chats it matches beside the label. */
  counted?: boolean;
}

const unread = (c: ChatChannelView) => c.unread > 0 && !c.muted;

export const FILTERS: Filter[] = [
  { id: "all", label: "All", test: () => true },
  { id: "unread", label: "Unread", test: unread, counted: true },
];

const KEY = "roster.chat.filter";

const nameOf = (c: ChatChannelView) => `${c.name} ${c.other?.name ?? ""}`.toLowerCase();

/** The filter's state and the chats it lets through, in the order given. */
export function useChatListFilter(all: ChatChannelView[]) {
  const [filter, setFilterState] = useState(() => {
    const saved = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(KEY) : null;
    return FILTERS.some((f) => f.id === saved) ? saved! : "all";
  });
  const [query, setQuery] = useState("");
  const setFilter = (id: string) => {
    setFilterState(id);
    try {
      sessionStorage.setItem(KEY, id);
    } catch {
      // Private mode: the choice lasts until the page closes.
    }
  };
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, all.filter(f.test).length])), [all]);
  const shown = useMemo(() => {
    const test = FILTERS.find((f) => f.id === filter)?.test ?? (() => true);
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((c) => test(c) && words.every((w) => nameOf(c).includes(w)));
  }, [all, filter, query]);
  return { filter, setFilter, query, setQuery, counts, shown, narrowed: filter !== "all" || !!query.trim() };
}

export function ChatListFilter({ filter, setFilter, query, setQuery, counts }: ReturnType<typeof useChatListFilter>) {
  const t = useT();
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" aria-hidden />
        <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Find a chat or person")} aria-label={t("Find a chat or person")} className="pl-9" />
      </div>
      <ToggleGroup variant="pills" aria-label={t("Show chats")}>
        {FILTERS.map((f) => (
          <ToggleGroupItem key={f.id} pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {t(f.label)}
            {f.counted && counts[f.id]! > 0 && <TabsCount>{counts[f.id]}</TabsCount>}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
