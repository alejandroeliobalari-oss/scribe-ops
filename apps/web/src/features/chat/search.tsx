/**
 * Message search in chat (docs/adr/0062). /chat?q= shows matching messages where the chat list
 * was; picking one opens its chat at that message (/chat/<id>?at=<number>&q=), so on a computer
 * the results stay on the left while the conversation shows on the right, like the chat apps.
 *
 * React Bits Pro has no search-results list (checked command-menu-1/3, empty-state-2, chat-1):
 * rows use the kit's Pro styles (itemRowInteractive, typeBodySm, text2/text3).
 */
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Search, SearchX, X } from "lucide-react";
import { hasChatQuery, parseChatQuery, snippetParts, type ChatSearchHit, type ChatSearchResults } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { itemRowInteractive, text2, text3, typeBodySm } from "@/components/ui/pro";
import { get } from "@/lib/api";
import { dateFormat } from "@scribe-ops/shared";
import { intlLocale, useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useChatBase } from "./api";
import { timeOf } from "./message";

export const searchKey = (q: string) => ["chat", "search", q] as const;

/** Worth asking the server: two letters, or a filter on its own. */
export const searchable = (q: string) => {
  const p = parseChatQuery(q);
  return p.terms.join("").length >= 2 || ((!!p.inChannel || !!p.from) && hasChatQuery(p));
};

export function useChatSearch(q: string, enabled = true) {
  const base = useChatBase();
  const query = q.trim();
  return useQuery({
    queryKey: searchKey(query),
    queryFn: () => get<ChatSearchResults>(`${base}/search?q=${encodeURIComponent(query)}`),
    enabled: enabled && searchable(query),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
}

/** The typed text, settled for a moment before searching. */
function useSettled(value: string, ms = 250): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** A message's words around the match, matched words in bold (never as HTML). */
export function Snippet({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className}>
      {snippetParts(text).map((p, i) =>
        p.match ? (
          <mark key={i} className="text-foreground rounded-[3px] bg-brand/15 px-0.5 font-semibold">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  );
}

/** "#Main chat" for channels, the person's name for a direct message. */
export const hitPlace = (h: Pick<ChatSearchHit, "channelKind" | "channelName">) => (h.channelKind === "direct" ? h.channelName : `#${h.channelName}`);

export function hitHref(h: Pick<ChatSearchHit, "channelId" | "seq" | "parentId">, q?: string): string {
  // A thread reply opens its thread beside the chat (docs/adr/0061).
  if (h.parentId) return `/chat/${h.channelId}?thread=${h.parentId}`;
  return `/chat/${h.channelId}?at=${h.seq}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
}

function whenShort(locale: "en" | "es", iso: string): string {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return timeOf(locale, iso);
  return dateFormat(intlLocale(locale), { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) }).format(d);
}

/** Search box and results, shown in place of the chat list while /chat has ?q=. */
export function MessageSearch({ activeId }: { activeId?: string }) {
  const t = useT();
  const locale = useLocale();
  const [params, setParams] = useSearchParams();
  const urlQ = params.get("q") ?? "";
  const [typed, setTyped] = useState(urlQ);
  const settled = useSettled(typed);
  const input = useRef<HTMLInputElement>(null);
  const results = useChatSearch(settled);
  const at = Number(params.get("at")) || null;

  // Keep the URL in step, so Back and a shared link keep the search.
  useEffect(() => {
    if (settled.trim() === urlQ.trim()) return;
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.set("q", settled);
        return next;
      },
      { replace: true },
    );
  }, [settled, urlQ, setParams]);
  // Opened from somewhere else with new words (e.g. the command bar).
  useEffect(() => setTyped((cur) => (cur.trim() === urlQ.trim() ? cur : urlQ)), [urlQ]);
  useEffect(() => {
    if (!activeId) input.current?.focus();
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.delete("q");
      return next;
    });
  const data = results.data;
  const ready = searchable(settled) && !!data && data.q === settled.trim();
  return (
    <div className="space-y-3 min-[600px]:flex min-[600px]:min-h-0 min-[600px]:flex-1 min-[600px]:flex-col min-[600px]:space-y-0 min-[600px]:gap-stack">
      <div className="flex items-center gap-inner">
        <Button variant="ghost" size="icon" aria-label={t("Back to chats")} title={t("Back to chats")} onClick={close}>
          <ArrowLeft />
        </Button>
        <h1 className="text-title-page font-title font-semibold">{t("Search messages")}</h1>
      </div>
      <div role="search" className="relative">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" aria-hidden />
        <Input
          ref={input}
          type="search"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !typed) close();
          }}
          aria-label={t("Search messages")}
          aria-describedby="chat-search-tips"
          placeholder={t("Words, in:#chat, from:@person")}
          className="pr-9 pl-9 [&::-webkit-search-cancel-button]:appearance-none"
          autoComplete="off"
        />
        {typed && (
          <button
            type="button"
            onClick={() => (setTyped(""), input.current?.focus())}
            aria-label={t("Clear search")}
            className="text-muted-foreground hover:text-foreground absolute top-1/2 right-1 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-control pointer-coarse:size-11 pointer-coarse:right-0"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      <p id="chat-search-tips" className={cn(typeBodySm, text3, "px-1")}>
        {data?.inChannel ? t("Only in #{name}.", { name: data.inChannel.name }) + " " : ""}
        {t("Tip: in:#main-chat and from:@sam narrow it down. Quotes find words together.")}
      </p>
      <div className="bg-card -mx-4 border-y sm:mx-0 sm:rounded-card sm:border min-[600px]:min-h-0 min-[600px]:flex-1 min-[600px]:overflow-y-auto" aria-busy={results.isFetching || undefined}>
        {!searchable(settled) ? (
          <EmptyState icon={Search} title={t("Find a message")} size="compact" className="py-10">
            {t("Type a word or two from the message, or a name with from:@.")}
          </EmptyState>
        ) : results.isError ? (
          <QueryError message={t("Couldn't search messages.")} onRetry={() => results.refetch()} />
        ) : !ready ? (
          <div className="space-y-2 p-3" role="status" aria-label={t("Searching")}>
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : data.unknown === "in" ? (
          <EmptyState icon={SearchX} title={t("No chat by that name")} size="compact" className="py-10">
            {t("Check the name after in:#, or search all chats.")}
          </EmptyState>
        ) : data.hits.length === 0 ? (
          <EmptyState icon={SearchX} title={t("No messages found")} size="compact" className="py-10">
            {t("Try fewer words, or the start of a word.")}
          </EmptyState>
        ) : (
          <>
            <p className="sr-only" role="status">
              {data.more ? t("Newest {n} matches", { n: data.hits.length }) : data.hits.length === 1 ? t("1 match") : t("{n} matches", { n: data.hits.length })}
            </p>
            <ul className="divide-y">
              {data.hits.map((h) => {
                const active = h.channelId === activeId && h.seq === at;
                return (
                  <li key={h.messageId}>
                    <Link
                      to={hitHref(h, settled.trim())}
                      aria-current={active ? "true" : undefined}
                      data-selected={active || undefined}
                      className={cn(itemRowInteractive, "selectable flex w-full flex-col items-stretch gap-0.5 rounded-none px-4 py-2.5 focus-visible:bg-accent", active && "bg-accent")}
                    >
                      <span className="flex items-baseline justify-between gap-stack">
                        <span className="min-w-0 truncate text-sm">
                          <span className="font-semibold">{h.authorName}</span>
                          <span className={text3}> · {hitPlace(h)}</span>
                        </span>
                        <time dateTime={h.createdAt} className={cn(typeBodySm, text3, "shrink-0 tabular-nums")}>
                          {whenShort(locale, h.createdAt)}
                        </time>
                      </span>
                      <Snippet text={h.snippet} className={cn(typeBodySm, text2, "line-clamp-2 break-words")} />
                    </Link>
                  </li>
                );
              })}
            </ul>
            {data.more && <p className={cn(typeBodySm, text3, "border-t px-4 py-2.5")}>{t("Showing the newest {n}. Add a word to narrow it down.", { n: data.hits.length })}</p>}
          </>
        )}
      </div>
    </div>
  );
}
