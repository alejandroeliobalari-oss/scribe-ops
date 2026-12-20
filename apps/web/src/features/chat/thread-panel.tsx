/**
 * A thread (docs/adr/0061): the message it started from, its replies, and a reply box. On a
 * laptop it sits beside the conversation, where the people panel goes; on phones and tablets it
 * is its own full-screen layer above the conversation, like the conversation is above the list.
 * Looked at Slack, Expensify and Patreon threads (Mobbin) for the layout: first message on top,
 * a "N replies" divider, replies, then the box.
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { ArrowLeft, Bell, BellOff, X } from "lucide-react";
import type { ChatChannelView, ChatMessageView } from "@scribe-ops/shared";
import { QueryError } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/auth";
import { setOpenThread } from "@/lib/chat-live";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { useChatActions, useChatBase, useThread } from "./api";
import { Composer } from "./chat-page";
import { useVisualViewport } from "./layout";
import { Message } from "./message";
import { deliver, removeFromOutbox, useOutbox } from "./outbox";

export function ThreadPanel({ channel, rootId, panel, onClose }: { channel: ChatChannelView; rootId: string; panel: boolean; onClose: () => void }) {
  const t = useT();
  const me = useMe();
  const thread = useThread(rootId);
  const actions = useChatActions(channel.id);
  const waiting = useOutbox(channel.id, me.userId, rootId);
  const qc = useQueryClient();
  const base = useChatBase();
  const scroller = useRef<HTMLDivElement>(null);
  const viewport = useVisualViewport(!panel);
  const replies = useMemo(() => thread.data?.replies ?? [], [thread.data]);
  const newest = replies.reduce((n, r) => Math.max(n, r.seq), 0);
  // New replies here don't count as unread while it's open.
  useEffect(() => {
    setOpenThread(rootId);
    return () => setOpenThread(null);
  }, [rootId]);
  const read = actions.readThread.mutate;
  const loaded = !!thread.data;
  useEffect(() => {
    if (loaded && document.visibilityState === "visible") read({ rootId, ...(newest ? { seq: newest } : {}) });
  }, [loaded, newest, rootId, read]);
  // Open at the newest reply, and stay there as replies come in.
  const last = waiting.at(-1)?.sendKey ?? replies.at(-1)?.id;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last, viewport.height]);
  // Esc closes the thread (keyboards), unless a menu or dialog has it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector(":popover-open, dialog[open]")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const root = thread.data?.root;
  const following = !!thread.data?.following;
  const layer = panel ? undefined : { height: viewport.height, transform: viewport.top ? `translateY(${viewport.top}px)` : undefined };
  const name = channel.kind === "direct" ? channel.name : `#${channel.name}`;
  const pendingView = (w: (typeof waiting)[number]): ChatMessageView => ({
    id: `pending:${w.sendKey}`,
    channelId: channel.id,
    authorUserId: me.userId,
    authorName: me.name,
    authorRole: me.role === "scribe" ? "scribe" : "manager",
    mine: true,
    body: w.body ?? null,
    shift: null,
    createdAt: w.at,
    pinnedAt: null,
    removedBy: null,
    seq: 0,
    sendKey: w.sendKey,
    parentId: rootId,
    replyCount: 0,
    lastReplyAt: null,
    editedAt: null,
    reactions: [],
  });

  return (
    <section
      aria-label={t("Thread")}
      className={cn(
        "bg-background flex min-w-0 flex-col",
        panel ? "min-h-0 w-[var(--panel-width,380px)] shrink-0 overflow-hidden rounded-card border" : "fixed inset-x-0 top-0 z-dialog",
      )}
      style={layer}
    >
      <header className={cn("flex shrink-0 items-center gap-stack border-b px-2 py-2 sm:px-3", !panel && "pt-[max(0.5rem,env(safe-area-inset-top))]")}>
        {!panel && (
          <Button variant="ghost" size="icon" aria-label={t("Back to the conversation")} onClick={onClose}>
            <ArrowLeft />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base leading-tight font-semibold">{t("Thread")}</h2>
          <p className="text-muted-foreground truncate text-xs">{name}</p>
        </div>
        {thread.data && (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={following}
            title={following ? t("Replies alert you. Select to stop.") : t("Get an alert when someone replies")}
            onClick={() => actions.follow.mutate({ rootId, following: !following })}
          >
            {following ? <Bell /> : <BellOff />} {following ? t("Following") : t("Follow")}
          </Button>
        )}
        {panel && (
          <Button variant="ghost" size="icon" aria-label={t("Close thread")} title={t("Close thread")} onClick={onClose}>
            <X />
          </Button>
        )}
      </header>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 sm:px-4" aria-live="polite" aria-relevant="additions">
        {thread.isPending && (
          <div className="space-y-3 pt-3">
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="ml-auto h-8 w-1/2" />
          </div>
        )}
        {thread.isError && <QueryError message={t("Couldn't load this thread.")} onRetry={() => thread.refetch()} />}
        {root && (
          <>
            <Message m={root} channel={channel} showAuthor scribe={me.role === "scribe"} />
            <p className="text-muted-foreground my-3 flex items-center gap-stack text-xs font-medium" role="separator">
              {replies.length === 1 ? t("1 reply") : replies.length ? t("{n} replies", { n: replies.length }) : t("No replies yet")}
              <span className="bg-border h-px flex-1" />
            </p>
            {replies.map((r, i) => {
              const prev = replies[i - 1];
              const showAuthor = !prev || prev.authorUserId !== r.authorUserId || new Date(r.createdAt).getTime() - new Date(prev.createdAt).getTime() > 5 * 60_000;
              return <Message key={r.id} m={r} channel={channel} showAuthor={showAuthor} scribe={me.role === "scribe"} />;
            })}
            {waiting.map((w, i) => (
              <Message
                key={w.sendKey}
                m={pendingView(w)}
                channel={channel}
                showAuthor={i === 0 && replies.at(-1)?.authorUserId !== me.userId}
                scribe={me.role === "scribe"}
                pending={w}
                onRetry={() => void deliver(qc, base, w.sendKey).catch(() => undefined)}
                onDiscard={() => removeFromOutbox(w.sendKey)}
              />
            ))}
          </>
        )}
      </div>
      {root && <Composer channel={channel} parentId={rootId} />}
    </section>
  );
}
