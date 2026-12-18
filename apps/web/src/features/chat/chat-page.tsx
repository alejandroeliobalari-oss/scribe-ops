/**
 * Chat (docs/adr/0024), for the scribe portal and the admin app. Phone first: the channel list
 * is one screen and a conversation another; on a wide admin screen they sit side by side.
 * The page scrolls as a whole and the composer sticks to the bottom, like a messaging app.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMentionPicker } from "@/features/manager-ai/mention-picker";
import { Link, NavLink, useParams } from "react-router";
import {
  ArrowLeft,
  Bell,
  BellOff,
  CalendarPlus,
  Hash,
  Hospital,
  Lock,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Pin,
  Plus,
  SendHorizontal,
  Settings2,
  SquarePen,
} from "lucide-react";
import { checkPatientInfo, type ChatChannelView, type ChatMessageView } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/auth";
import { fmtDay, intlLocale, useLocale, useT } from "@/lib/i18n";
import { patientInfoMessage } from "@/lib/patient-info";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api";
import { flatMessages, useChannels, useChatActions, useChatMentionable, useMessages } from "./api";
import { Avatar, ChannelDialog, NewMessageDialog, PinnedDialog, ShareShiftDialog, SnoozeAllDialog, SnoozeDialog, snoozeLabel, snoozeUntilShort } from "./dialogs";
import { Message, timeOf } from "./message";

type Variant = "portal" | "admin";

export function ChatPage({ variant }: { variant: Variant }) {
  const { channelId } = useParams();
  const t = useT();
  useDocumentTitle(t("Chat"));
  const twoPane = variant === "admin";
  return (
    <div className={cn(twoPane && "lg:grid lg:grid-cols-[19rem_minmax(0,1fr)] lg:gap-6")}>
      <aside className={cn(channelId && (twoPane ? "hidden lg:block" : "hidden"))}>
        <ChannelList variant={variant} activeId={channelId} />
      </aside>
      {channelId ? (
        <Conversation key={channelId} channelId={channelId} variant={variant} />
      ) : (
        twoPane && (
          <div className="hidden lg:block">
            <EmptyState icon={MessagesSquare} title={t("Pick a conversation")} className="rounded-card border py-16">
              {t("Or start one with New message.")}
            </EmptyState>
          </div>
        )
      )}
    </div>
  );
}

function ChannelIcon({ c }: { c: ChatChannelView }) {
  if (c.kind === "direct") return <Avatar name={c.name} />;
  const Icon = c.kind === "announcements" ? Megaphone : c.kind === "everyone" ? MessageCircle : c.kind === "client" ? Hospital : c.kind === "topic" && c.managersOnly ? Lock : Hash;
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-9 shrink-0 items-center justify-center rounded-pill",
        c.kind === "everyone" || c.kind === "announcements" || c.kind === "client" ? "bg-primary/10 text-link" : "bg-muted text-muted-foreground",
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}

function shortWhen(locale: "en" | "es", iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return timeOf(locale, iso);
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "short", day: "numeric" }).format(d);
}

function ChannelList({ variant, activeId }: { variant: Variant; activeId?: string }) {
  const t = useT();
  const locale = useLocale();
  const me = useMe();
  const channels = useChannels();
  const [newMsg, setNewMsg] = useState(false);
  const [newChannel, setNewChannel] = useState(false);
  const [snoozeAll, setSnoozeAll] = useState(false);
  const manager = me.role !== "scribe";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-stack">
        <h1 className="text-title-page font-semibold">{t("Chat")}</h1>
        <div className="flex flex-wrap items-center gap-inner">
          <Button size="icon-sm" variant="ghost" aria-label={t("Snooze all chats")} title={t("Snooze all chats")} aria-haspopup="dialog" onClick={() => setSnoozeAll(true)} disabled={!channels.data?.length}>
            <BellOff />
          </Button>
          {manager && (
            <Button size="sm" variant="outline" onClick={() => setNewChannel(true)}>
              <Plus /> {t("Channel")}
            </Button>
          )}
          <Button size="sm" onClick={() => setNewMsg(true)}>
            <SquarePen /> {t("New message")}
          </Button>
        </div>
      </div>
      <nav aria-label={t("Conversations")} className="bg-card -mx-4 border-y sm:mx-0 sm:rounded-card sm:border">
        {channels.isPending && (
          <div className="space-y-2 p-3">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        )}
        {channels.isError && <QueryError message={t("Couldn't load chat.")} onRetry={() => channels.refetch()} />}
        <ul className="divide-y">
          {channels.data?.map((c, i) => {
            const prev = channels.data[i - 1];
            const heading = c.kind === "direct" && prev?.kind !== "direct" ? t("Direct messages") : c.kind === "topic" && prev?.kind !== "topic" ? t("Channels") : null;
            return (
              <li key={c.id}>
                {heading && <p className="bg-muted/40 text-muted-foreground px-4 py-1.5 text-xs font-medium">{heading}</p>}
                <NavLink
                  to={`/chat/${c.id}`}
                  className={cn("hover:bg-accent/60 flex items-center gap-stack px-4 py-2.5 focus-visible:bg-accent", c.id === activeId && "bg-accent")}
                  aria-current={c.id === activeId ? "page" : undefined}
                >
                  <ChannelIcon c={c} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-stack">
                      <span className={cn("truncate text-sm", c.unread ? "font-semibold" : "font-medium")}>{c.kind === "everyone" || c.kind === "announcements" ? t(c.name) : c.name}</span>
                      {c.lastMessage && <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{shortWhen(locale, c.lastMessage.at)}</span>}
                    </span>
                    <span className="flex items-center justify-between gap-stack">
                      <span className={cn("truncate text-xs", c.unread ? "text-foreground" : "text-muted-foreground")}>
                        {c.lastMessage
                          ? `${c.kind === "direct" ? "" : `${c.lastMessage.authorName}: `}${c.lastMessage.preview === "Open shift" ? t("Open shift") : c.lastMessage.preview}`
                          : c.description
                            ? t(c.description)
                            : t("No messages yet")}
                      </span>
                      <span className="flex shrink-0 items-center gap-inner">
                        {c.muted && (
                          <span className="text-muted-foreground flex items-center gap-inner text-xs" title={t(snoozeLabel(c, intlLocale(locale)) ?? "Snoozed")}>
                            <BellOff className="size-3.5" aria-label={t(snoozeLabel(c, intlLocale(locale)) ?? "Snoozed")} />
                            {c.snoozedUntil && <span className="tabular-nums">{snoozeUntilShort(c.snoozedUntil, intlLocale(locale))}</span>}
                          </span>
                        )}
                        {c.unread > 0 && (
                          <Badge className={cn("h-5 min-w-5 justify-center rounded-pill px-1.5 tabular-nums", c.muted && "bg-muted-foreground")} aria-label={t("{n} unread", { n: c.unread })}>
                            {c.unread >= 99 ? "99+" : c.unread}
                          </Badge>
                        )}
                      </span>
                    </span>
                  </span>
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
      {variant === "portal" && <p className="text-muted-foreground px-1 text-xs">{t("Never share patient information in chat.")}</p>}
      <NewMessageDialog open={newMsg} onOpenChange={setNewMsg} />
      {snoozeAll && <SnoozeAllDialog channels={channels.data ?? []} open={snoozeAll} onOpenChange={setSnoozeAll} />}
      {manager && newChannel && <ChannelDialog open={newChannel} onOpenChange={setNewChannel} />}
    </div>
  );
}

function dayLabel(t: ReturnType<typeof useT>, locale: "en" | "es", iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return t("Today");
  if (d.toDateString() === yesterday.toDateString()) return t("Yesterday");
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return fmtDay(locale, local, { weekday: "long", month: "short", day: "numeric" });
}

const nearBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 240;

function Conversation({ channelId, variant }: { channelId: string; variant: Variant }) {
  const t = useT();
  const locale = useLocale();
  const me = useMe();
  const channels = useChannels();
  const channel = channels.data?.find((c) => c.id === channelId);
  const messages = useMessages(channelId);
  const actions = useChatActions(channelId);
  const list = useMemo(() => flatMessages(messages.data), [messages.data]);
  const newest = list.at(-1)?.id;
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const first = useRef(true);
  const wasNearBottom = useRef(true);

  // Keep the newest message in view: on opening, and when something new arrives while you're at the bottom.
  useLayoutEffect(() => {
    if (!newest) return;
    if (first.current || wasNearBottom.current) window.scrollTo({ top: document.documentElement.scrollHeight });
    first.current = false;
  }, [newest]);
  useEffect(() => {
    const onScroll = () => (wasNearBottom.current = nearBottom());
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  // Opening the channel, or a new message while it's open, marks it read.
  const read = actions.read.mutate;
  useEffect(() => {
    if (newest && document.visibilityState === "visible") read(channelId);
  }, [newest, channelId, read]);

  if (channels.isSuccess && !channel) {
    return (
      <EmptyState icon={MessagesSquare} title={t("This conversation isn't available")} action={<Link to="/chat" className="text-link text-sm font-medium">{t("Back to chat")}</Link>}>
        {t("It may have been archived, or it's for another division.")}
      </EmptyState>
    );
  }
  const scribe = me.role === "scribe";
  const title = channel ? (channel.kind === "everyone" || channel.kind === "announcements" ? t(channel.name) : channel.name) : "";
  return (
    <section aria-label={title || t("Conversation")} className="flex min-h-[60svh] flex-col">
      <header className="flex items-center gap-stack border-b pb-3">
        <Button asChild variant="ghost" size="icon-sm" className={cn(variant === "admin" && "lg:hidden")} aria-label={t("Back to chat")}>
          <Link to="/chat">
            <ArrowLeft />
          </Link>
        </Button>
        {channel ? <ChannelIcon c={channel} /> : <Skeleton className="size-9 rounded-pill" />}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base leading-tight font-semibold">{title}</h1>
          {channel?.description && <p className="text-muted-foreground truncate text-xs">{channel.kind === "everyone" || channel.kind === "announcements" ? t(channel.description) : channel.description}</p>}
        </div>
        {channel && (
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={channel.muted ? t(snoozeLabel(channel, intlLocale(locale)) ?? "Snoozed") : t("Snooze alerts")}
              title={channel.muted ? t(snoozeLabel(channel, intlLocale(locale)) ?? "Snoozed") : t("Snooze alerts")}
              aria-haspopup="dialog"
              onClick={() => setSnoozeOpen(true)}
            >
              {channel.muted ? <BellOff /> : <Bell />}
            </Button>
            {channel.kind === "topic" && channel.canModerate && (
              <Button variant="ghost" size="icon-sm" aria-label={t("Channel settings")} title={t("Channel settings")} onClick={() => setSettingsOpen(true)}>
                <Settings2 />
              </Button>
            )}
          </div>
        )}
      </header>
      {channel && channel.pinned > 0 && (
        <button
          type="button"
          onClick={() => setPinnedOpen(true)}
          className="bg-warning/10 hover:bg-warning/15 mt-2 flex items-center gap-stack rounded-control px-3 py-2 text-left text-sm"
        >
          <Pin className="text-warning-foreground size-4" aria-hidden />
          <span className="font-medium">{channel.pinned === 1 ? t("1 pinned message") : t("{n} pinned messages", { n: channel.pinned })}</span>
        </button>
      )}

      <div className="flex-1 py-3" aria-live="polite" aria-relevant="additions">
        {messages.hasNextPage && (
          <div className="mb-2 flex justify-center">
            <Button variant="ghost" size="sm" loading={messages.isFetchingNextPage} onClick={() => messages.fetchNextPage()}>
              {t("Show earlier messages")}
            </Button>
          </div>
        )}
        {messages.isPending && (
          <div className="space-y-3">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="ml-auto h-8 w-1/2" />
            <Skeleton className="h-8 w-3/5" />
          </div>
        )}
        {messages.isError && <QueryError message={t("Couldn't load messages.")} onRetry={() => messages.refetch()} />}
        {messages.isSuccess && list.length === 0 && (
          <EmptyState icon={MessageCircle} title={t("No messages yet")}>
            {channel?.canPost ? t("Say hello, or share a shift someone could pick up.") : t("Messages from the managers show up here.")}
          </EmptyState>
        )}
        {channel &&
          list.map((m, i) => {
            const prev: ChatMessageView | undefined = list[i - 1];
            const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
            const showAuthor = newDay || !prev || prev.authorUserId !== m.authorUserId || prev.authorRole !== m.authorRole;
            return (
              <div key={m.id}>
                {newDay && (
                  <p className="text-muted-foreground my-3 text-center text-xs font-medium">
                    <span className="bg-background rounded-pill border px-2.5 py-0.5">{dayLabel(t, locale, m.createdAt)}</span>
                  </p>
                )}
                <Message m={m} channel={channel} showAuthor={showAuthor} scribe={scribe} />
              </div>
            );
          })}
      </div>

      {channel && <Composer channel={channel} variant={variant} />}
      {channel && pinnedOpen && <PinnedDialog channel={channel} open={pinnedOpen} onOpenChange={setPinnedOpen} />}
      {channel && snoozeOpen && <SnoozeDialog channel={channel} open={snoozeOpen} onOpenChange={setSnoozeOpen} />}
      {channel && settingsOpen && <ChannelDialog channel={channel} open={settingsOpen} onOpenChange={setSettingsOpen} />}
    </section>
  );
}

/** Coarse pointers (phones) get Enter for a new line, like most phone messaging apps; keyboards send on Enter. */
const sendsOnEnter = () => typeof window !== "undefined" && !window.matchMedia?.("(pointer: coarse)").matches;

function Composer({ channel, variant }: { channel: ChatChannelView; variant: Variant }) {
  const t = useT();
  const actions = useChatActions(channel.id);
  const [text, setText] = useState("");
  const [share, setShare] = useState(false);
  // Mentions (COM5, docs/adr/0031): "@" opens a list of everyone in this chat, Scribes included
  // (inbox #53). A mention alerts them even while they've snoozed the chat.
  const field = useRef<HTMLTextAreaElement>(null);
  const people = useChatMentionable(channel.id, text.includes("@"));
  const mention = useMentionPicker(text, setText, field, "textarea", people);
  const findings = useMemo(() => checkPatientInfo(text), [text]);
  const blocked = findings.some((f) => f.severity === "block");
  const send = actions.send;
  const error =
    patientInfoMessage(send.error) ??
    (send.error instanceof ApiError && send.error.status === 409 ? t("That shift can't be shared any more.") : send.error ? t("Couldn't send. Check your connection and try again.") : null);
  // Above the phone tab bar: both shells have one (the portal's shows below 40rem, POR1).
  const bottom =
    variant === "admin" ? "bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0" : "bottom-[calc(3.5rem+env(safe-area-inset-bottom))] sm:bottom-0";

  if (!channel.canPost) {
    return (
      <p className={cn("bg-muted/60 text-muted-foreground sticky rounded-control px-3 py-2.5 text-center text-sm", bottom)}>
        {channel.kind === "announcements" || channel.managersOnly ? t("Only managers post here.") : t("You can't post here.")}
      </p>
    );
  }
  const submit = () => {
    const body = text.trim();
    if (!body || blocked) return;
    send.mutate({ body }, { onSuccess: () => setText("") });
  };
  return (
    <div data-composer className={cn("bg-background/95 supports-[backdrop-filter]:bg-background/80 sticky -mx-4 space-y-2 border-t px-4 pt-2 pb-2 backdrop-blur sm:mx-0 sm:px-0", bottom)}>
      {findings.length > 0 && <NoPatientInfo value={text} />}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <form
        className="relative flex items-end gap-inner"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {mention.popup && <div className="absolute bottom-full left-10 mb-1 [&>ul]:mt-0">{mention.popup}</div>}
        <Button type="button" variant="ghost" size="icon" aria-label={t("Share a shift")} title={t("Share a shift")} onClick={() => setShare(true)}>
          <CalendarPlus />
        </Button>
        <textarea
          ref={field}
          {...mention.fieldProps}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (mention.onKeyDown(e)) return;
            if (e.key === "Enter" && !e.shiftKey && sendsOnEnter()) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
          maxLength={2000}
          aria-label={t("Message")}
          placeholder={t("Message (no patient info)")}
          aria-invalid={blocked || undefined}
          className="border-input placeholder:text-muted-foreground focus-visible:border-ring aria-invalid:border-destructive field-sizing-content max-h-36 min-h-9 flex-1 resize-none rounded-sheet border bg-transparent px-3.5 py-2 text-sm"
        />
        <Button type="submit" size="icon" className="rounded-pill" aria-label={t("Send")} disabled={!text.trim() || blocked} loading={send.isPending}>
          <SendHorizontal />
        </Button>
      </form>
      {share && (
        <ShareShiftDialog
          channelId={channel.id}
          open={share}
          onOpenChange={setShare}
          pending={send.isPending}
          onPick={(shiftId) =>
            send.mutate(
              { shiftId, ...(text.trim() && !blocked ? { body: text.trim() } : {}) },
              {
                onSuccess: () => {
                  setShare(false);
                  setText("");
                },
              },
            )
          }
        />
      )}
    </div>
  );
}
