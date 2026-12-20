/**
 * Saved messages and "Drafts and sent" (docs/adr/0063): two places in the chat list that hold only
 * my own things. Pattern from Slack's "Later" and "Drafts & sent" and Telegram's Saved Messages
 * (Mobbin), in Roster's light look: rows in the chat list, a plain list on the right.
 */
import { Link, NavLink } from "react-router";
import { ArrowLeft, AtSign, Bookmark, BookmarkX, MessageSquareReply, MessageSquareText, SendHorizontal, SquarePen, Trash2 } from "lucide-react";
import { chatPreview, dateFormat, type ChatChannelKind, type ChatMessageView, type ChatPlace } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TabsContent } from "@/components/ui/tabs";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { intlLocale, useLocale, useT } from "@/lib/i18n";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { useChannels, useChatActions, useSaved, useSent, useThreads } from "./api";
import { useChatDrafts, useDiscardDraft } from "./drafts";
import { ChatText } from "./format";

function when(locale: "en" | "es", iso: string | number): string {
  const d = new Date(iso);
  const today = new Date();
  const opts: Intl.DateTimeFormatOptions =
    d.toDateString() === today.toDateString() ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
  return dateFormat(intlLocale(locale), opts).format(d);
}

function placeName(t: ReturnType<typeof useT>, p: { name: string; kind: ChatChannelKind }): string {
  if (p.kind === "direct") return p.name;
  if (p.kind === "everyone" || p.kind === "announcements") return t(p.name);
  return `#${p.name}`;
}

/**
 * The rows at the top of the chat list: Threads and Mentions (docs/adr/0061), then Drafts and sent
 * and Saved (docs/adr/0063).
 */
export function PersonalLinks({ activeId }: { activeId?: string }) {
  const t = useT();
  const drafts = useChatDrafts().size;
  const saved = useSaved().data?.length ?? 0;
  const newReplies = useThreads().data?.unreadThreads ?? 0;
  const row = (to: string, active: boolean, Icon: typeof Bookmark, label: string, count: number, unread?: string) => (
    <NavLink
      to={to}
      className={cn("selectable hover:bg-accent/60 flex items-center gap-stack px-4 py-2 text-sm focus-visible:bg-accent", active && "bg-accent font-medium", unread && "font-semibold")}
      aria-current={active ? "page" : undefined}
      data-selected={active || undefined}
    >
      <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <span className="flex-1 truncate">{label}</span>
      {count > 0 &&
        (unread ? (
          <span className="bg-brand text-brand-foreground inline-flex h-5 min-w-5 items-center justify-center rounded-pill px-1.5 text-xs font-semibold tabular-nums" aria-label={unread}>
            {count}
          </span>
        ) : (
          <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
        ))}
    </NavLink>
  );
  return (
    // Its own list, outside Conversations, so the chats keep their order there.
    <nav aria-label={t("Threads, mentions and saved")} className="bg-card -mx-4 shrink-0 border-y py-1 sm:mx-0 sm:rounded-card sm:border">
      {row("/chat/threads", activeId === "threads", MessageSquareReply, t("Threads"), newReplies, t("{n} threads with new replies", { n: newReplies }))}
      {row("/chat/mentions", activeId === "mentions", AtSign, t("Mentions"), 0)}
      {row("/chat/drafts", activeId === "drafts", SquarePen, t("Drafts and sent"), drafts)}
      {row("/chat/saved", activeId === "saved", Bookmark, t("Saved"), saved)}
    </nav>
  );
}

export function PersonalView({ view, wide }: { view: "saved" | "drafts"; wide: boolean }) {
  const t = useT();
  const title = view === "saved" ? t("Saved") : t("Drafts and sent");
  useDocumentTitle(title);
  return (
    <section aria-label={title} className={cn("bg-background flex min-w-0 flex-1 flex-col", wide ? "min-h-0 overflow-hidden rounded-card border" : "min-h-[60vh]")}>
      <header className="flex shrink-0 items-center gap-stack border-b px-2 py-2 sm:px-3">
        <Button asChild variant="ghost" size="icon" className="min-[600px]:hidden" aria-label={t("Back to chat")}>
          <Link to="/chat">
            <ArrowLeft />
          </Link>
        </Button>
        <h1 className="flex-1 truncate px-1 text-base leading-tight font-semibold">{title}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{view === "saved" ? <SavedList /> : <DraftsAndSent />}</div>
    </section>
  );
}

function Item({ place, at, children, actions }: { place: ChatPlace; at: string | number; children: React.ReactNode; actions: React.ReactNode }) {
  const t = useT();
  const locale = useLocale();
  return (
    <li className="group px-4 py-3">
      <p className="text-muted-foreground flex items-baseline justify-between gap-stack text-xs">
        <Link to={`/chat/${place.id}`} className="text-foreground truncate font-medium hover:underline">
          {placeName(t, place)}
        </Link>
        <time dateTime={new Date(at).toISOString()} className="shrink-0 tabular-nums">
          {when(locale, at)}
        </time>
      </p>
      <div className="mt-1 text-sm">{children}</div>
      <div className="mt-1.5 flex flex-wrap gap-inner">{actions}</div>
    </li>
  );
}

function Loading() {
  return (
    <div className="space-y-3 p-4">
      <Skeleton className="h-12" />
      <Skeleton className="h-12" />
    </div>
  );
}

function SavedList() {
  const t = useT();
  const saved = useSaved();
  const actions = useChatActions();
  if (saved.isPending) return <Loading />;
  if (saved.isError) return <QueryError message={t("Couldn't load saved messages.")} onRetry={() => saved.refetch()} />;
  if (!saved.data.length) {
    return (
      <EmptyState icon={Bookmark} title={t("Nothing saved yet")} className="py-16">
        {t("Hover over a message and pick Save for later, or tap ⋯ on a phone. Only you see what you save.")}
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y">
      {saved.data.map((s) => (
        <Item
          key={s.message.id}
          place={s.channel}
          at={s.message.createdAt}
          actions={
            <>
              <Button asChild size="sm" variant="outline">
                <Link to={`/chat/${s.channel.id}`}>
                  <MessageSquareText /> {t("Open chat")}
                </Link>
              </Button>
              <Button size="sm" variant="ghost" onClick={() => actions.save.mutate({ id: s.message.id, channelId: s.channel.id, saved: false })}>
                <BookmarkX /> {t("Remove from saved")}
              </Button>
            </>
          }
        >
          <SavedBody m={s.message} />
        </Item>
      ))}
    </ul>
  );
}

function SavedBody({ m }: { m: ChatMessageView }) {
  const t = useT();
  if (m.removedBy) return <p className="text-muted-foreground italic">{t("This message was removed.")}</p>;
  return (
    <>
      <p className="text-muted-foreground mb-0.5 text-xs">{m.authorRole === "system" ? t("Roster") : m.authorName}</p>
      {m.body ? <ChatText text={m.body} /> : m.shift ? <p>{t("Open shift")}</p> : null}
    </>
  );
}

function DraftsAndSent() {
  const t = useT();
  const drafts = useChatDrafts();
  const [tab, setTab] = usePageTab(["drafts", "sent"] as const, "drafts");
  return (
    <PageTabs
      label={t("Drafts and sent")}
      value={tab}
      onValueChange={setTab}
      className="px-2 pt-1"
      items={[
        { value: "drafts", label: t("Drafts"), count: drafts.size },
        { value: "sent", label: t("Sent") },
      ]}
    >
      <TabsContent value="drafts">
        <DraftList />
      </TabsContent>
      <TabsContent value="sent">
        <SentList />
      </TabsContent>
    </PageTabs>
  );
}

function DraftList() {
  const t = useT();
  const drafts = useChatDrafts();
  const channels = useChannels();
  const discard = useDiscardDraft();
  const byId = new Map((channels.data ?? []).map((c) => [c.id, c]));
  const list = [...drafts.entries()].filter(([id]) => byId.has(id)).sort((a, b) => b[1].at - a[1].at);
  if (channels.isPending) return <Loading />;
  if (!list.length) {
    return (
      <EmptyState icon={SquarePen} title={t("No drafts")} className="py-16">
        {t("Start writing in any chat and it waits here until you send it, on your phone and computer.")}
      </EmptyState>
    );
  }
  return (
    <ul className="-mx-2 divide-y">
      {list.map(([id, d]) => {
        const c = byId.get(id)!;
        return (
          <Item
            key={id}
            place={c}
            at={d.at}
            actions={
              <>
                <Button asChild size="sm" variant="outline">
                  <Link to={`/chat/${id}`}>
                    <SquarePen /> {t("Keep writing")}
                  </Link>
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => discard(id)}>
                  <Trash2 /> {t("Delete draft")}
                </Button>
              </>
            }
          >
            <p className="text-muted-foreground line-clamp-3 whitespace-pre-wrap">{chatPreview(d.body, false)}</p>
          </Item>
        );
      })}
    </ul>
  );
}

function SentList() {
  const t = useT();
  const sent = useSent();
  if (sent.isPending) return <Loading />;
  if (sent.isError) return <QueryError message={t("Couldn't load sent messages.")} onRetry={() => sent.refetch()} />;
  const items = sent.data.pages.flatMap((p) => p.items);
  if (!items.length) {
    return (
      <EmptyState icon={SendHorizontal} title={t("Nothing sent yet")} className="py-16">
        {t("Messages you send show up here, newest first.")}
      </EmptyState>
    );
  }
  return (
    <>
      <ul className="-mx-2 divide-y">
        {items.map(({ message: m, channel }) => (
          <Item
            key={m.id}
            place={channel}
            at={m.createdAt}
            actions={
              <Button asChild size="sm" variant="ghost">
                <Link to={`/chat/${channel.id}`}>
                  <MessageSquareText /> {t("Open chat")}
                </Link>
              </Button>
            }
          >
            {m.body ? <ChatText text={m.body} /> : <p>{t("Open shift")}</p>}
          </Item>
        ))}
      </ul>
      {sent.hasNextPage && (
        <div className="flex justify-center py-3">
          <Button variant="ghost" size="sm" loading={sent.isFetchingNextPage} onClick={() => void sent.fetchNextPage()}>
            {t("Show older")}
          </Button>
        </div>
      )}
    </>
  );
}
