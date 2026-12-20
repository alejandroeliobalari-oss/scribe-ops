/**
 * Threads and Mentions (docs/adr/0061), at /chat/threads and /chat/mentions: the threads you
 * follow, newest reply first, with what's new; and the chat messages that @mentioned you. Each
 * opens where it happened. Kept light: text rows, no message bubbles.
 */
import { Link } from "react-router";
import { ArrowLeft, AtSign, MessagesSquare } from "lucide-react";
import { dateFormat, type ChatMentionView, type ChatThreadView } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { intlLocale, useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useMentions, useThreads } from "./api";
import { Avatar } from "./dialogs";
import { timeOf } from "./message";

const placeOf = (kind: string, name: string) => (kind === "direct" ? name : `#${name}`);
const linkOf = (channelId: string, threadId: string | null) => (threadId ? `/chat/${channelId}?thread=${threadId}` : `/chat/${channelId}`);

function Frame({ title, back, children }: { title: string; back: boolean; children: React.ReactNode }) {
  const t = useT();
  return (
    <section aria-label={title} className="flex min-w-0 flex-1 flex-col gap-stack min-[600px]:min-h-0">
      <div className="flex items-center gap-stack">
        {back && (
          <Button asChild variant="ghost" size="icon" aria-label={t("Back to chat")}>
            <Link to="/chat">
              <ArrowLeft />
            </Link>
          </Button>
        )}
        <h1 className="text-title-page font-title font-semibold">{title}</h1>
      </div>
      <div className="bg-card -mx-4 border-y sm:mx-0 sm:rounded-card sm:border min-[600px]:min-h-0 min-[600px]:flex-1 min-[600px]:overflow-y-auto">{children}</div>
    </section>
  );
}

function Loading() {
  return (
    <div className="space-y-2 p-3">
      <Skeleton className="h-14" />
      <Skeleton className="h-14" />
    </div>
  );
}

export function ThreadsView({ back }: { back: boolean }) {
  const t = useT();
  const q = useThreads();
  return (
    <Frame title={t("Threads")} back={back}>
      {q.isPending && <Loading />}
      {q.isError && <QueryError message={t("Couldn't load threads.")} onRetry={() => q.refetch()} />}
      {q.data?.threads.length === 0 && (
        <EmptyState icon={MessagesSquare} title={t("No threads yet")} className="py-16">
          {t("Threads you start, reply in or are mentioned in show up here.")}
        </EmptyState>
      )}
      <ul className="divide-y">
        {q.data?.threads.map((x) => (
          <ThreadRow key={x.root.id} x={x} />
        ))}
      </ul>
    </Frame>
  );
}

function ThreadRow({ x }: { x: ChatThreadView }) {
  const t = useT();
  const locale = useLocale();
  const words = (body: string | null, removed: boolean) => (removed ? t("Message removed") : (body ?? t("Open shift")));
  return (
    <li>
      <Link to={linkOf(x.channelId, x.root.id)} className="hover:bg-accent/60 focus-visible:bg-accent block px-4 py-3">
        <span className="text-muted-foreground flex items-center justify-between gap-stack text-xs">
          <span className="truncate font-medium">{placeOf(x.channelKind, x.channelName)}</span>
          {x.unread > 0 && (
            <Badge className="bg-brand text-brand-foreground h-5 min-w-5 justify-center rounded-pill px-1.5 tabular-nums" aria-label={t("{n} new replies", { n: x.unread })}>
              {x.unread}
            </Badge>
          )}
        </span>
        <span className="mt-1 flex items-start gap-stack">
          <Avatar name={x.root.authorName} className="size-7" />
          <span className="min-w-0 flex-1">
            <span className={cn("block text-sm", x.unread ? "font-semibold" : "font-medium")}>{x.root.authorName}</span>
            <span className="text-foreground line-clamp-2 text-sm">{words(x.root.body, !!x.root.removedBy)}</span>
          </span>
        </span>
        {x.latest.length > 0 && (
          <span className="border-border mt-2 ml-3 block space-y-1 border-l-2 pl-3">
            {x.latest.map((r) => (
              <span key={r.id} className="block truncate text-xs">
                <span className="font-semibold">{r.authorName}</span> <span className="text-muted-foreground">{words(r.body, !!r.removedBy)}</span>
              </span>
            ))}
          </span>
        )}
        <span className="text-link mt-1.5 block text-xs font-semibold">
          {x.root.replyCount === 1 ? t("1 reply") : t("{n} replies", { n: x.root.replyCount })}
          {x.root.lastReplyAt && <span className="text-muted-foreground font-normal"> · {t("Last reply {time}", { time: timeOf(locale, x.root.lastReplyAt) })}</span>}
        </span>
      </Link>
    </li>
  );
}

export function MentionsView({ back }: { back: boolean }) {
  const t = useT();
  const q = useMentions();
  return (
    <Frame title={t("Mentions")} back={back}>
      {q.isPending && <Loading />}
      {q.isError && <QueryError message={t("Couldn't load mentions.")} onRetry={() => q.refetch()} />}
      {q.data?.length === 0 && (
        <EmptyState icon={AtSign} title={t("No mentions yet")} className="py-16">
          {t("When someone @mentions you in chat, it shows up here.")}
        </EmptyState>
      )}
      <ul className="divide-y">
        {q.data?.map((x) => (
          <MentionRow key={x.id} x={x} />
        ))}
      </ul>
    </Frame>
  );
}

function MentionRow({ x }: { x: ChatMentionView }) {
  const t = useT();
  const locale = useLocale();
  const day = new Date(x.at).toDateString() === new Date().toDateString() ? timeOf(locale, x.at) : dateFormat(intlLocale(locale), { month: "short", day: "numeric" }).format(new Date(x.at));
  return (
    <li>
      <Link to={linkOf(x.channelId, x.threadId)} className="hover:bg-accent/60 focus-visible:bg-accent flex items-start gap-stack px-4 py-3">
        <Avatar name={x.byName} className="size-8" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-stack text-xs">
            <span className="truncate">
              <span className="font-semibold">{x.byName}</span> <span className="text-muted-foreground">{x.threadId ? t("in a thread in {place}", { place: placeOf(x.channelKind, x.channelName) }) : t("in {place}", { place: placeOf(x.channelKind, x.channelName) })}</span>
            </span>
            <time dateTime={x.at} className="text-muted-foreground shrink-0 tabular-nums">
              {day}
            </time>
          </span>
          <span className={cn("mt-0.5 line-clamp-2 text-sm", !x.excerpt && "text-muted-foreground italic")}>{x.excerpt ?? t("Message removed")}</span>
        </span>
      </Link>
    </li>
  );
}
