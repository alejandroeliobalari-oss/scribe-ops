/**
 * Chat (docs/adr/0024), for the scribe portal and the admin app. Phone first: the channel list
 * is one screen and a conversation another, a full-screen layer that keeps the composer above
 * the keyboard (CHT6). On wider screens chat fills the window (CHT1): channels on the left,
 * messages in the middle and, in the admin app on a wide screen, people and shared shifts on
 * the right. The list and the messages scroll on their own.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMentionPicker } from "@/features/manager-ai/mention-picker";
import { Link, NavLink, useNavigate, useParams, useSearchParams } from "react-router";
import {
  ArrowDown,
  ArrowLeft,
  AtSign,
  Bell,
  BellOff,
  CalendarPlus,
  Hash,
  Hospital,
  Lock,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  MessageSquareReply,
  Pin,
  Plus,
  Search,
  SendHorizontal,
  PanelRight,
  Settings2,
  ShieldAlert,
  SquarePen,
  Type,
} from "lucide-react";
import { continueList, insertLink, toggleList, toggleMark, type Edit } from "@scribe-ops/shared";
import { chatPreview, checkPatientInfo, type ChatChannelView, type ChatMessagesPage, type ChatMessageView, dateFormat } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/auth";
import { fmtDay, fmtShiftWhen, intlLocale, useLocale, useT } from "@/lib/i18n";
import { useChatDrafts, useComposerDraft } from "./drafts";
import { PersonalLinks, PersonalView } from "./personal-views";
import { FormatBar, formatShortcut, LinkDialog } from "./format-bar";
import { ChatListFilter, useChatListFilter } from "./list-filter";
import { patientInfoMessage } from "@/lib/patient-info";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { ApiError, get } from "@/lib/api";
import { flatMessages, useChannels, useChatActions, useChatBase, useChatMentionable, useMessages, useThreads } from "./api";
import { ThreadPanel } from "./thread-panel";
import { MentionsView, ThreadsView } from "./views";
import { deliver, removeFromOutbox, useOutbox, useOutboxFlusher } from "./outbox";
import { setOpenChannel, useOnline, useTyping } from "@/lib/chat-live";
import { liveSend } from "@/lib/live";
import { TYPING_EVERY_MS } from "@scribe-ops/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFillHeight, useMediaQuery, useVisualViewport, WIDE_QUERY } from "./layout";
import { LONG_LIST } from "@/lib/long-list";
import { Avatar, ChannelDialog, NewMessageDialog, PinnedDialog, ShareShiftDialog, SnoozeAllDialog, SnoozeDialog, snoozeLabel, snoozeUntilShort } from "./dialogs";
import { Message, timeOf } from "./message";
import { MessageSearch } from "./search";

type Variant = "portal" | "admin";

export function ChatPage({ variant }: { variant: Variant }) {
  const { channelId } = useParams();
  // An open thread needs the room: on a laptop the list steps aside, and comes back on very wide screens.
  const [search] = useSearchParams();
  const threadOpen = !!channelId && !!search.get("thread");
  const t = useT();
  useDocumentTitle(t("Chat"));
  useOpenDirect();
  const me = useMe();
  // Messages written offline, or whose send dropped, go out once the connection is back.
  useOutboxFlusher(useChatBase(), me.userId);
  const wide = useMediaQuery(WIDE_QUERY);
  const box = useRef<HTMLDivElement>(null);
  // CHT1: on wider screens chat fills the window; the list and the messages scroll on their own.
  useFillHeight(box, wide);
  const twoPane = variant === "admin";
  // /chat?q= : message search takes the list's place (docs/adr/0062).
  const searching = useSearchParams()[0].has("q");
  return (
    <div ref={box} data-wide={twoPane || undefined} className="min-[600px]:flex min-[600px]:min-h-0 min-[600px]:gap-group">
      <aside
        aria-label={t("Chats")}
        className={cn(
          "min-w-0 min-[600px]:min-h-0 min-[600px]:flex-col",
                    // TAB3: list and conversation side by side from 600px (tablets, unfolded foldables).
          twoPane ? "min-[600px]:w-[min(var(--panel-width,360px),40%)] min-[600px]:flex-none" : "min-[600px]:flex-1",
          !channelId ? "min-[600px]:flex" : twoPane ? (threadOpen ? "hidden min-[600px]:max-lg:flex 2xl:flex" : "hidden min-[600px]:flex") : "hidden",
        )}
      >
        {searching ? <MessageSearch activeId={channelId} /> : <ChannelList variant={variant} activeId={channelId} />}
      </aside>
      {channelId === "saved" || channelId === "drafts" ? (
        <PersonalView key={channelId} view={channelId} wide={wide} />
      ) : channelId === "threads" || channelId === "mentions" ? (
        // Threads and Mentions (docs/adr/0061): in the conversation's place.
        channelId === "threads" ? (
          <ThreadsView back={!twoPane || !wide} />
        ) : (
          <MentionsView back={!twoPane || !wide} />
        )
      ) : channelId ? (
        <Conversation key={channelId} channelId={channelId} variant={variant} wide={wide} />
      ) : (
        twoPane && (
          <div className="hidden min-w-0 flex-1 min-[600px]:flex">
            <EmptyState icon={MessagesSquare} title={t("Choose a conversation")} className="flex-1 justify-center rounded-card border py-16">
              {t("Or start one with New message.")}
            </EmptyState>
          </div>
        )
      )}
    </div>
  );
}

/** /chat?dm=<userId> opens (or starts) a direct message with that person, e.g. from the command bar. */
function useOpenDirect() {
  const [params] = useSearchParams();
  const dm = params.get("dm");
  const navigate = useNavigate();
  const direct = useChatActions().direct.mutate;
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!dm || asked.current === dm) return;
    asked.current = dm;
    direct(dm, {
      onSuccess: ({ id }) => navigate(`/chat/${id}`, { replace: true }),
      onError: () => navigate("/chat", { replace: true }),
    });
  }, [dm, direct, navigate]);
}

function ChannelIcon({ c }: { c: ChatChannelView }) {
  if (c.kind === "direct") return <Avatar name={c.name} userId={c.other?.userId} />;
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
  return dateFormat(intlLocale(locale), { month: "short", day: "numeric" }).format(d);
}

function channelName(t: ReturnType<typeof useT>, c: ChatChannelView): string {
  return c.kind === "everyone" || c.kind === "announcements" ? t(c.name) : c.name;
}

const sectionOf = (c: ChatChannelView) => (c.kind === "direct" ? "Direct messages" : c.kind === "topic" ? "Channels" : null);

function ChannelList({ variant, activeId }: { variant: Variant; activeId?: string }) {
  const t = useT();
  const me = useMe();
  const channels = useChannels();
  const [newMsg, setNewMsg] = useState(false);
  const [newChannel, setNewChannel] = useState(false);
  const [snoozeAll, setSnoozeAll] = useState(false);
  const manager = me.role !== "scribe";
  // CHT2: chats with something new come first, newest first; the rest keep their usual order.
  const all = channels.data ?? [];
  // B4: the Find box and All / Unread chips narrow the list (list-filter.tsx).
  const filter = useChatListFilter(all);
  const unread = filter.shown
    .filter((c) => c.unread > 0 && !c.muted)
    .sort((a, b) => (b.lastMessage?.at ?? "").localeCompare(a.lastMessage?.at ?? ""));
  const rest = filter.shown.filter((c) => !unread.includes(c));
  return (
    <div className="space-y-3 min-[600px]:flex min-[600px]:min-h-0 min-[600px]:flex-1 min-[600px]:flex-col min-[600px]:space-y-0 min-[600px]:gap-stack">
      <div className="flex flex-wrap items-center justify-between gap-stack">
        {/* On phones the top bar (admin) or the Chat | Scribes switch (portal) already names this page,
            so the h1 is for screen readers only there (index.css); the buttons keep to the right. */}
        <h1 data-page-title className="text-title-page font-title font-semibold">
          {t("Chat")}
        </h1>
        <div className="ml-auto flex flex-wrap items-center gap-inner">
          <Button asChild size="icon-sm" variant="ghost" aria-label={t("Search messages")} title={t("Search messages")}>
            <Link to="/chat?q=">
              <Search />
            </Link>
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={t("Snooze all chats")} title={t("Snooze all chats")} aria-haspopup="dialog" onClick={() => setSnoozeAll(true)} disabled={!all.length}>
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
      <PersonalLinks activeId={activeId} />
      {all.length > 0 && <ChatListFilter {...filter} />}
      <nav aria-label={t("Conversations")} className="bg-card -mx-4 border-y sm:mx-0 sm:rounded-card sm:border min-[600px]:min-h-0 min-[600px]:flex-1 min-[600px]:overflow-y-auto">
        {channels.isPending && (
          <div className="space-y-2 p-3">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        )}
        {channels.isError && <QueryError message={t("Couldn't load chat.")} onRetry={() => channels.refetch()} />}
        {filter.narrowed && filter.shown.length === 0 && <p className="text-muted-foreground px-4 py-6 text-center text-sm">{t("No chats match.")}</p>}
        {unread.length > 0 && (
          <>
            {filter.filter !== "unread" && <SectionLabel>{t("Unread")}</SectionLabel>}
            <ul className="divide-y border-b">
              {unread.map((c) => (
                <ChannelRow key={c.id} c={c} active={c.id === activeId} />
              ))}
            </ul>
          </>
        )}
        <ul className="divide-y">
          {rest.map((c, i) => {
            const prev = rest[i - 1];
            const heading = prev ? (sectionOf(c) !== sectionOf(prev) ? sectionOf(c) : null) : (sectionOf(c) ?? (unread.length > 0 ? "Other chats" : null));
            return (
              <li key={c.id}>
                {heading && <SectionLabel>{t(heading)}</SectionLabel>}
                <ChannelLink c={c} active={c.id === activeId} />
              </li>
            );
          })}
        </ul>
      </nav>
      <NewMessageDialog open={newMsg} onOpenChange={setNewMsg} />
      {snoozeAll && <SnoozeAllDialog channels={all} open={snoozeAll} onOpenChange={setSnoozeAll} />}
      {manager && newChannel && <ChannelDialog open={newChannel} onOpenChange={setNewChannel} />}
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="bg-muted/40 text-muted-foreground px-4 py-1.5 text-xs font-medium">{children}</p>;
}

function ChannelRow({ c, active }: { c: ChatChannelView; active: boolean }) {
  return (
    <li>
      <ChannelLink c={c} active={active} />
    </li>
  );
}

function ChannelLink({ c, active }: { c: ChatChannelView; active: boolean }) {
  const t = useT();
  const locale = useLocale();
  // A chat I've started writing in shows the draft, like the chat apps do (docs/adr/0063).
  const draft = useChatDrafts().get(c.id);
  const preview = c.lastMessage
    ? `${c.kind === "direct" || c.lastMessage.authorName === "" ? "" : `${c.lastMessage.authorName}: `}${c.lastMessage.preview === "Open shift" ? t("Open shift") : c.lastMessage.preview}`
    : c.description
      ? t(c.description)
      : t("No messages yet");
  const snoozed = c.muted ? t(snoozeLabel(c, intlLocale(locale)) ?? "Snoozed") : null;
  return (
    <NavLink
      to={`/chat/${c.id}`}
      className={cn("selectable hover:bg-accent/60 flex items-center gap-stack px-4 py-2.5 focus-visible:bg-accent", active && "bg-accent")}
      aria-current={active ? "page" : undefined}
      data-selected={active || undefined}
    >
      <ChannelIcon c={c} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-stack">
          <span className={cn("truncate text-sm", c.unread ? "font-semibold" : "font-medium")}>{channelName(t, c)}</span>
          {c.lastMessage && (
            <time dateTime={c.lastMessage.at} className={cn("shrink-0 text-xs tabular-nums", c.unread && !c.muted ? "text-brand font-medium" : "text-muted-foreground")}>
              {shortWhen(locale, c.lastMessage.at)}
            </time>
          )}
        </span>
        <span className="flex items-center justify-between gap-stack">
          {draft && !active ? (
            <span className="text-muted-foreground truncate text-xs">
              <span className="text-link font-medium">{t("Draft:")}</span> {chatPreview(draft.body, false)}
            </span>
          ) : (
            <span className={cn("truncate text-xs", c.unread ? "text-foreground font-medium" : "text-muted-foreground")}>{preview}</span>
          )}
          <span className="flex shrink-0 items-center gap-inner">
            {snoozed && (
              <span className="text-muted-foreground flex items-center gap-inner text-xs" title={snoozed}>
                <BellOff className="size-3.5" aria-label={snoozed} />
                {c.snoozedUntil && <span className="tabular-nums">{snoozeUntilShort(c.snoozedUntil, intlLocale(locale))}</span>}
              </span>
            )}
            {c.unread > 0 && (
              <Badge className={cn("bg-brand text-brand-foreground h-5 min-w-5 justify-center rounded-pill px-1.5 tabular-nums", c.muted && "bg-muted-foreground text-background")} aria-label={t("{n} unread", { n: c.unread })}>
                {c.unread >= 99 ? "99+" : c.unread}
              </Badge>
            )}
          </span>
        </span>
      </span>
    </NavLink>
  );
}

function dayLabel(t: ReturnType<typeof useT>, locale: "en" | "es", iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return t("Today");
  if (d.toDateString() === yesterday.toDateString()) return t("Yesterday");
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return fmtDay(locale, local, { weekday: "long", month: "short", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

/** Within this distance of the bottom, new messages scroll into view. */
const NEAR_BOTTOM = 240;

/** The messages from a little before message `at` on, for opening an older search result. */
function useAround(channelId: string, at: number | null, enabled: boolean) {
  const base = useChatBase();
  return useQuery({
    queryKey: ["chat", "around", channelId, at],
    queryFn: () => get<ChatMessagesPage>(`${base}/channels/${channelId}/messages?after=${Math.max(0, (at ?? 1) - 16)}`),
    enabled,
    staleTime: 60_000,
  });
}

function Conversation({ channelId, variant, wide }: { channelId: string; variant: Variant; wide: boolean }) {
  const t = useT();
  // ?thread=<message id> opens that thread (docs/adr/0061); links from alerts use it too.
  const [params, setParams] = useSearchParams();
  const threadId = params.get("thread");
  const openThread = (m: ChatMessageView) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set("thread", m.id);
      return next;
    });
  const closeThread = () =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete("thread");
        return next;
      },
      { replace: true },
    );
  const locale = useLocale();
  const me = useMe();
  const channels = useChannels();
  const channel = channels.data?.find((c) => c.id === channelId);
  const scroller = useRef<HTMLDivElement>(null);
  const wasNearBottom = useRef(true);
  const messages = useMessages(channelId);
  const actions = useChatActions(channelId);
  const live = useMemo(() => flatMessages(messages.data), [messages.data]);
  // ?at=<number>: opened from a search result (docs/adr/0062). A recent message is already loaded;
  // an older one loads with the messages around it, until "Jump to latest".
  const at = Number(params.get("at")) || null;
  const atLoaded = at !== null && live.some((m) => m.seq === at);
  const around = useAround(channelId, at, messages.isSuccess && at !== null && !atLoaded);
  const older = at !== null && !atLoaded && !!around.data;
  // Catch-up pages carry thread replies too; they belong in their thread, not here.
  const list = older ? around.data!.messages.filter((m) => !m.parentId) : live;
  const leaveOlder = () =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete("at");
        return next;
      },
      { replace: true },
    );
  const waiting = useOutbox(channelId, me.userId);
  const qc = useQueryClient();
  const base = useChatBase();
  // New messages here don't count as unread while it's on screen (docs/adr/0060).
  useEffect(() => {
    setOpenChannel(channelId);
    return () => setOpenChannel(null);
  }, [channelId]);
  // The "New" line: after where I'd read up to when I opened the chat. Stays put while I'm here.
  const readFrom = useRef<number | null>(null);
  if (readFrom.current === null && channel) readFrom.current = channel.lastReadSeq;
  const firstNew = readFrom.current === null ? -1 : list.findIndex((m) => m.seq > readFrom.current! && !m.mine && m.authorUserId !== me.userId);
  const newest = waiting.at(-1)?.sendKey ?? list.at(-1)?.id;
  const newestSeq = live.reduce((n, m) => Math.max(n, m.seq), 0);
  // Scrolled up while something new came in: offer a way back down.
  const [away, setAway] = useState(false);
  const [missed, setMissed] = useState(0);
  const lastCount = useRef(list.length);
  useEffect(() => {
    const added = list.length - lastCount.current;
    lastCount.current = list.length;
    if (added > 0 && added < 50 && !wasNearBottom.current) setMissed((n) => n + added);
  }, [list.length]);
  const toBottom = () => {
    if (older) return leaveOlder();
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setMissed(0);
  };
  const oldest = list[0]?.id;
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const first = useRef(true);
  const olderFrom = useRef<number | null>(null);
  // CHT6: on a phone the conversation is its own layer that follows the visible area, so the
  // keyboard pushes the composer up instead of covering it, and the tab bar stays out of the way.
  const viewport = useVisualViewport(!wide);

  // Keep the newest message in view: on opening, and when something new arrives while you're at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!newest || !el) return;
    // Opening with unread messages: start at the "New" line, like the chat apps do.
    const line = first.current ? el.querySelector<HTMLElement>("[data-new-line]") : null;
    if (line) el.scrollTop = Math.max(0, line.offsetTop - 48);
    else if (first.current || wasNearBottom.current) el.scrollTop = el.scrollHeight;
    if (wasNearBottom.current) setMissed(0);
    first.current = false;
  }, [newest]);
  // A search result: put that message in the middle and light it up for a moment.
  const target = at === null ? undefined : list.find((m) => m.seq === at)?.id;
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    const el = target ? document.getElementById(`msg-${target}`) : null;
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    setFlash(target!);
    const t = setTimeout(() => setFlash(null), 2400);
    return () => clearTimeout(t);
  }, [target]);
  // Sending while looking at older messages goes back to the newest.
  useEffect(() => {
    if (older && waiting.length) leaveOlder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting.length]);
  // Earlier messages load above without moving what you're reading.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && olderFrom.current !== null) {
      el.scrollTop += el.scrollHeight - olderFrom.current;
      olderFrom.current = null;
    }
  }, [oldest]);
  // The keyboard opening shrinks the view: stay at the newest message if you were there.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && wasNearBottom.current) el.scrollTop = el.scrollHeight;
  }, [viewport.height]);
  // Opening the channel, or a new message while it's open, marks it read.
  const read = actions.read.mutate;
  useEffect(() => {
    if (newestSeq && document.visibilityState === "visible") read({ id: channelId, seq: newestSeq });
  }, [newestSeq, channelId, read]);

  const layer = wide ? undefined : { height: viewport.height, transform: viewport.top ? `translateY(${viewport.top}px)` : undefined };
  const frame = cn(
    "bg-background flex min-w-0 flex-col",
    wide ? "min-h-0 flex-1 overflow-hidden rounded-card border" : "fixed inset-x-0 top-0 z-dialog",
  );

  if (channels.isSuccess && !channel) {
    return (
      <section aria-label={t("Conversation")} className={frame} style={layer}>
        <EmptyState
          icon={MessagesSquare}
          title={t("This conversation isn't available")}
          className="flex-1 justify-center"
          action={
            <Link to="/chat" className="text-link text-sm font-medium underline underline-offset-4">
              {t("Back to chat")}
            </Link>
          }
        >
          {t("It may have been archived, or it's for another division.")}
        </EmptyState>
      </section>
    );
  }
  const scribe = me.role === "scribe";
  const title = channel ? channelName(t, channel) : "";
  const [detailsOpen, setDetailsOpen] = useDetailsOpen();
  // The third pane only fits on a laptop and up; tablets get the list and the conversation (TAB3).
  const large = useMediaQuery("(min-width: 64rem)");
  // A thread takes the third pane on a laptop; elsewhere it's its own layer over the conversation.
  const threadPanel = wide && large;
  const details = variant === "admin" && channel && wide && large && detailsOpen && !threadId;
  return (
    <div className={cn("min-w-0 min-[600px]:flex min-[600px]:min-h-0 min-[600px]:flex-1 min-[600px]:gap-group", !wide && "contents")}>
      <section aria-label={title || t("Conversation")} className={frame} style={layer}>
        <header className={cn("flex shrink-0 items-center gap-stack border-b px-2 py-2 sm:px-3", !wide && "pt-[max(0.5rem,env(safe-area-inset-top))]")}>
          <Button asChild variant="ghost" size="icon" className={cn(variant === "admin" && "min-[600px]:hidden")} aria-label={params.has("q") ? t("Back to search") : t("Back to chat")}>
            <Link to={params.has("q") ? `/chat?q=${encodeURIComponent(params.get("q") ?? "")}` : "/chat"}>
              <ArrowLeft />
            </Link>
          </Button>
          {channel ? <ChannelIcon c={channel} /> : <Skeleton className="size-9 rounded-pill" />}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base leading-tight font-semibold">{title}</h1>
            {channel?.kind === "direct" && <OnlineLine userId={channel.other?.userId} />}
            {channel?.description && <p className="text-muted-foreground truncate text-xs">{channel.kind === "everyone" || channel.kind === "announcements" ? t(channel.description) : channel.description}</p>}
          </div>
          {channel && (
            <div className="flex items-center">
              <Button
                variant="ghost"
                size="icon"
                aria-label={channel.muted ? t(snoozeLabel(channel, intlLocale(locale)) ?? "Snoozed") : t("Snooze alerts")}
                title={channel.muted ? t(snoozeLabel(channel, intlLocale(locale)) ?? "Snoozed") : t("Snooze alerts")}
                aria-haspopup="dialog"
                onClick={() => setSnoozeOpen(true)}
              >
                {channel.muted ? <BellOff /> : <Bell />}
              </Button>
              {variant === "admin" && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="hidden lg:inline-flex"
                  aria-label={t("People and shared shifts")}
                  title={t("People and shared shifts")}
                  aria-pressed={detailsOpen}
                  onClick={() => setDetailsOpen(!detailsOpen)}
                >
                  <PanelRight />
                </Button>
              )}
              {channel.kind === "topic" && channel.canModerate && (
                <Button variant="ghost" size="icon" aria-label={t("Channel settings")} title={t("Channel settings")} onClick={() => setSettingsOpen(true)}>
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
            className="bg-warning/10 hover:bg-warning/15 flex shrink-0 items-center gap-stack border-b px-4 py-2 text-left text-sm"
          >
            <Pin className="text-warning-foreground size-4" aria-hidden />
            <span className="font-medium">{channel.pinned === 1 ? t("1 pinned message") : t("{n} pinned messages", { n: channel.pinned })}</span>
          </button>
        )}

        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget;
            wasNearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
            setAway(!wasNearBottom.current);
            if (wasNearBottom.current) setMissed(0);
          }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 sm:px-4"
          aria-live="polite"
          aria-relevant="additions"
        >
          {messages.hasNextPage && !older && (
            <div className="mt-2 flex justify-center">
              <Button
                variant="ghost"
                size="sm"
                loading={messages.isFetchingNextPage}
                onClick={() => {
                  olderFrom.current = scroller.current?.scrollHeight ?? null;
                  void messages.fetchNextPage();
                }}
              >
                {t("Show earlier messages")}
              </Button>
            </div>
          )}
          {messages.isPending && (
            <div className="space-y-3 pt-3">
              <Skeleton className="h-8 w-2/3" />
              <Skeleton className="ml-auto h-8 w-1/2" />
              <Skeleton className="h-8 w-3/5" />
            </div>
          )}
          {messages.isError && <QueryError message={t("Couldn't load messages.")} onRetry={() => messages.refetch()} />}
          {messages.isSuccess && list.length === 0 && (
            <EmptyState icon={MessageCircle} title={t("No messages yet")} className="h-full justify-center">
              {channel?.canPost ? t("Say hello, or share a shift someone could pick up.") : t("Messages from the managers show up here.")}
            </EmptyState>
          )}
          {channel &&
            list.map((m, i) => {
              const prev: ChatMessageView | undefined = list[i - 1];
              const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
              // CHT5: a run from one person stacks under one name, unless 5 minutes pass.
              const gap = prev ? new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() > 5 * 60_000 : true;
              const showAuthor = newDay || !prev || gap || prev.authorUserId !== m.authorUserId || prev.authorRole !== m.authorRole;
              return (
                <div
                  key={m.id}
                  id={`msg-${m.id}`}
                  data-found={m.id === target || undefined}
                  className={cn(list.length > LONG_LIST && "offscreen-skip [--row-estimate:4rem]", "rounded-control transition-colors duration-700", flash === m.id && "bg-brand/10")}
                >
                  {newDay && (
                    <p className="text-muted-foreground sticky top-2 z-sticky my-3 text-center text-xs font-medium">
                      <span className="bg-background rounded-pill border px-2.5 py-0.5 shadow-raised">{dayLabel(t, locale, m.createdAt)}</span>
                    </p>
                  )}
                  {i === firstNew && (
                    <p data-new-line className="text-destructive my-2 flex items-center gap-stack text-xs font-semibold" role="separator" aria-label={t("New messages")}>
                      <span className="bg-destructive/70 h-px flex-1" />
                      {t("New")}
                    </p>
                  )}
                  <Message m={m} channel={channel} showAuthor={showAuthor} scribe={scribe} onOpenThread={openThread} />
                </div>
              );
            })}
          {channel &&
            !older &&
            waiting.map((w, i) => {
              const prev = i === 0 ? list.at(-1) : undefined;
              const view: ChatMessageView = {
                id: `pending:${w.sendKey}`,
                channelId,
                authorUserId: me.userId,
                authorName: me.name,
                authorRole: scribe ? "scribe" : "manager",
                mine: true,
                body: w.body ?? null,
                shift: null,
                createdAt: w.at,
                pinnedAt: null,
                removedBy: null,
                seq: 0,
                sendKey: w.sendKey,
                parentId: null,
                replyCount: 0,
                lastReplyAt: null,
                editedAt: null,
                reactions: [],
              };
              return (
                <div key={w.sendKey}>
                  <Message
                    m={view}
                    channel={channel}
                    showAuthor={i === 0 && (!prev || prev.authorUserId !== me.userId)}
                    scribe={scribe}
                    pending={w}
                    onRetry={() => void deliver(qc, base, w.sendKey).catch(() => undefined)}
                    onDiscard={() => removeFromOutbox(w.sendKey)}
                  />
                </div>
              );
            })}
        </div>
        {(away || older) && (
          <div className="pointer-events-none relative">
            <Button size="sm" className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 rounded-pill shadow-raised" onClick={toBottom}>
              <ArrowDown /> {older ? t("Jump to latest") : missed > 0 ? (missed === 1 ? t("1 new message") : t("{n} new messages", { n: missed })) : t("Jump to latest")}
            </Button>
          </div>
        )}
        {channel && <Typing channelId={channel.id} />}

        {channel && <Composer channel={channel} />}
      </section>
      {details && <ConversationDetails channel={channel} list={list} />}
      {channel && threadId && <ThreadPanel key={threadId} channel={channel} rootId={threadId} panel={threadPanel} onClose={closeThread} />}
      {channel && pinnedOpen && <PinnedDialog channel={channel} open={pinnedOpen} onOpenChange={setPinnedOpen} />}
      {channel && snoozeOpen && <SnoozeDialog channel={channel} open={snoozeOpen} onOpenChange={setSnoozeOpen} />}
      {channel && settingsOpen && <ChannelDialog channel={channel} open={settingsOpen} onOpenChange={setSettingsOpen} />}
    </div>
  );
}

const DETAILS_KEY = "roster.chat.details";

/** The people and shared shifts panel: open by default on very wide screens, remembered once changed. */
function useDetailsOpen(): [boolean, (open: boolean) => void] {
  const roomy = useMediaQuery("(min-width: 96rem)");
  const [chosen, setChosen] = useState<boolean | null>(() => {
    try {
      const v = localStorage.getItem(DETAILS_KEY);
      return v === null ? null : v === "1";
    } catch {
      return null;
    }
  });
  const set = (open: boolean) => {
    setChosen(open);
    try {
      localStorage.setItem(DETAILS_KEY, open ? "1" : "0");
    } catch {
      /* private mode */
    }
  };
  return [chosen ?? roomy, set];
}

/** CHT1: on a wide screen, who's in the chat and the shifts shared in it, beside the messages. */
function ConversationDetails({ channel, list }: { channel: ChatChannelView; list: ChatMessageView[] }) {
  const t = useT();
  const locale = useLocale();
  const people = useChatMentionable(channel.id, true);
  const shifts = list.filter((m) => m.shift && !m.removedBy).slice(-6).reverse();
  const shown = (people.data ?? []).slice(0, 12);
  const more = (people.data?.length ?? 0) - shown.length;
  return (
    <aside aria-label={t("About this chat")} className="hidden w-[var(--panel-width,360px)] shrink-0 flex-col gap-group overflow-y-auto rounded-card border p-4 lg:flex">
      <section className="space-y-2">
        <h2 className="text-title-card font-semibold">{t("Shared shifts")}</h2>
        {shifts.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("Shifts shared here show up in this list.")}</p>
        ) : (
          <ul className="space-y-1">
            {shifts.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  className="hover:bg-accent w-full rounded-control px-2 py-1.5 text-left"
                  onClick={() => document.getElementById(`msg-${m.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}
                >
                  <span className="block text-sm font-medium tabular-nums">{fmtShiftWhen(locale, m.shift!)}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {m.shift!.siteName} · {t(SHIFT_STATE[m.shift!.state])}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="text-title-card font-semibold">
          {t("People")} {people.data && <span className="text-muted-foreground font-normal tabular-nums">({people.data.length})</span>}
        </h2>
        {people.isPending && <Skeleton className="h-16" />}
        <ul className="space-y-1.5">
          {shown.map((p) => (
            <li key={p.userId} className="flex items-center gap-stack text-sm">
              <Avatar name={p.name} className="size-7" />
              <span className="truncate">{p.name}</span>
            </li>
          ))}
        </ul>
        {more > 0 && <p className="text-muted-foreground text-xs">{t("and {n} more", { n: more })}</p>}
      </section>
    </aside>
  );
}

const SHIFT_STATE: Record<NonNullable<ChatMessageView["shift"]>["state"], string> = {
  open: "Open",
  posted: "Posted for pickup",
  filled: "Filled",
  cancelled: "Cancelled",
  started: "Already started",
};

/** "Online" under a direct message's name while they have Roster open (docs/adr/0063). */
function OnlineLine({ userId }: { userId?: string }) {
  const t = useT();
  const online = useOnline(userId);
  if (!online) return null;
  return (
    <p className="text-muted-foreground flex items-center gap-inner text-xs">
      <span aria-hidden className="bg-success size-2 rounded-pill" />
      {t("Online")}
    </p>
  );
}

/** "Jordan is typing…" under the messages (docs/adr/0060). */
function Typing({ channelId }: { channelId: string }) {
  const t = useT();
  const names = useTyping(channelId);
  const text =
    names.length === 0 ? "" : names.length === 1 ? t("{name} is typing…", { name: names[0]! }) : names.length === 2 ? t("{a} and {b} are typing…", { a: names[0]!, b: names[1]! }) : t("Several people are typing…");
  return (
    <p className="text-muted-foreground h-5 shrink-0 truncate px-4 text-xs" aria-live="polite">
      {text}
    </p>
  );
}

/** Coarse pointers (phones) get Enter for a new line, like most phone messaging apps; keyboards send on Enter. */
const sendsOnEnter = () => typeof window !== "undefined" && !window.matchMedia?.("(pointer: coarse)").matches;

/** The message box. With parentId it replies in that thread (docs/adr/0061): words only, no shift cards. */
export function Composer({ channel, parentId }: { channel: ChatChannelView; parentId?: string }) {
  const t = useT();
  const me = useMe();
  const actions = useChatActions(channel.id);
  // The formatting bar: always shown on computers; on phones it opens with the Aa button.
  const [formatOpen, setFormatOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [text, setTextState] = useState("");
  const [share, setShare] = useState(false);
  // FRM15 + docs/adr/0063: a half-written message survives a reload or a call, and follows me to
  // my other devices (a thread's stays on this one, docs/adr/0061). The server's copy can arrive a moment after the chat opens.
  const draft = useComposerDraft(channel.id, parentId ?? null);
  const touched = useRef(false);
  useEffect(() => {
    if (touched.current || !draft.start) return;
    touched.current = true;
    setTextState(draft.start);
  }, [draft.start]);
  /** Every change to the words goes through here, so the draft keeps up. */
  const setText = (next: string) => {
    touched.current = true;
    setTextState(next);
    draft.typed(next, checkPatientInfo(next).some((f) => f.severity === "block"));
  };
  // Mentions (COM5, docs/adr/0031): "@" opens a list of everyone in this chat, Scribes included
  // (inbox #53). A mention alerts them even while they've snoozed the chat.
  const field = useRef<HTMLTextAreaElement>(null);
  const mentionable = useChatMentionable(channel.id, text.includes("@"));
  // Managers can @channel (or @here) to alert everyone reading it, snoozed or not (docs/adr/0061).
  const everyone = me.role !== "scribe" && channel.kind !== "direct" && !parentId;
  const people = useMemo(
    () => ({ data: mentionable.data && everyone ? [{ userId: "@channel", name: "channel" }, { userId: "@here", name: "here" }, ...mentionable.data] : mentionable.data }),
    [mentionable.data, everyone],
  );
  const mention = useMentionPicker(text, setText, field, "textarea", people);
  const findings = useMemo(() => checkPatientInfo(text), [text]);
  const blocked = findings.some((f) => f.severity === "block");
  const send = actions.send;
  // Tell the others I'm typing, at most every few seconds while I keep going.
  const typedAt = useRef(0);
  const typed = () => {
    const now = Date.now();
    if (now - typedAt.current < TYPING_EVERY_MS) return;
    typedAt.current = now;
    liveSend({ t: "typing", ch: channel.id });
  };
  const error =
    patientInfoMessage(send.error) ??
    (send.error instanceof ApiError && send.error.status === 409 ? t("That shift can't be shared any more.") : send.error ? t("Couldn't send. Check your connection and try again.") : null);
  const keyboard = sendsOnEnter();

  if (!channel.canPost) {
    return (
      <p className="bg-muted/60 text-muted-foreground shrink-0 border-t px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-sm">
        {channel.kind === "announcements" || channel.managersOnly ? t("Only managers post here.") : t("You can't post here.")}
      </p>
    );
  }
  const sent = () => {
    touched.current = true;
    setTextState("");
    draft.sent();
  };
  // Formatting (docs/adr/0063): the bar and the shortcuts change the selected words in place.
  const apply = (edit: (e: Edit) => Edit | null) => {
    const el = field.current;
    if (!el) return false;
    const next = edit({ text, start: el.selectionStart, end: el.selectionEnd });
    if (!next) return false;
    setText(next.text);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(next.start, next.end);
    });
    return true;
  };
  // Instant send (docs/adr/0060): the box clears and the message shows at once as "Sending".
  const submit = () => {
    const body = text.trim();
    if (!body || blocked) return;
    typedAt.current = 0;
    send.mutate({ body, ...(parentId ? { parentId } : {}) });
    sent();
  };
  return (
    <div data-composer className="bg-background shrink-0 space-y-2 border-t px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-4">
      {/* CHT4: one fixed line, instead of the placeholder and a note under the list. */}
      <p className="text-muted-foreground flex items-center gap-inner text-xs">
        <ShieldAlert className="size-3.5 shrink-0" aria-hidden />
        {t("No patient information in chat.")}
        {/* Chat tasks (ADR 0041): a manager's AI may read messages sent to them; scribe-to-scribe chats are never read. */}
        {me.role === "scribe" && <span className="hidden sm:inline"> {t("Managers' AI may turn messages to them into tasks. Chats between scribes stay private.")}</span>}
      </p>
      {findings.length > 0 && <NoPatientInfo value={text} />}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <form
        className="bg-card focus-within:border-ring @container relative rounded-sheet border aria-invalid:border-destructive"
        aria-invalid={blocked || undefined}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {mention.popup && <div className="absolute bottom-full left-2 mb-1 [&>ul]:mt-0">{mention.popup}</div>}
        <FormatBar open={formatOpen} onMark={(m) => apply((e) => toggleMark(e, m))} onList={(k) => apply((e) => toggleList(e, k))} onLink={() => setLinkOpen(true)} />
        <textarea
          ref={field}
          {...mention.fieldProps}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value.trim()) typed();
          }}
          onKeyDown={(e) => {
            if (mention.onKeyDown(e)) return;
            const shortcut = formatShortcut(e);
            if (shortcut) {
              e.preventDefault();
              if (shortcut === "link") setLinkOpen(true);
              else if (shortcut === "ul" || shortcut === "ol") apply((x) => toggleList(x, shortcut));
              else apply((x) => toggleMark(x, shortcut));
              return;
            }
            const newLine = e.key === "Enter" && (e.shiftKey || !sendsOnEnter());
            // In a list, a new line carries the list on (an empty item ends it).
            if (newLine && !e.nativeEvent.isComposing && apply(continueList)) {
              e.preventDefault();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && sendsOnEnter()) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
          maxLength={2000}
          aria-label={t("Message")}
          placeholder={parentId ? t("Reply…") : t("Message {name}", { name: channelName(t, channel) })}
          aria-invalid={blocked || undefined}
          enterKeyHint={keyboard ? "send" : "enter"}
          autoComplete="off"
          // CHT3: grows with what you write, up to 5 lines, then scrolls.
          className="placeholder:text-muted-foreground field-sizing-content block max-h-[calc(5lh+1rem)] min-h-11 w-full resize-none bg-transparent px-3.5 py-2.5 text-base outline-none md:text-sm"
        />
        <div className="flex items-center gap-inner px-1.5 pb-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn("md:hidden", formatOpen && "bg-accent")}
            aria-label={t("Formatting")}
            title={t("Formatting")}
            aria-pressed={formatOpen}
            onClick={() => setFormatOpen((v) => !v)}
          >
            <Type />
          </Button>
          {!parentId && (
            <Button type="button" variant="ghost" size="sm" className="whitespace-nowrap" onClick={() => setShare(true)} aria-haspopup="dialog">
              <CalendarPlus /> {t("Share a shift")}
            </Button>
          )}
          {keyboard && <span className="text-muted-foreground ml-auto hidden truncate text-xs @md:inline">{t("Enter to send, shift+Enter for a new line")}</span>}
          <Button type="submit" size="sm" className={cn("ml-auto rounded-pill whitespace-nowrap", keyboard && "@md:ml-0")} disabled={blocked}>
            <SendHorizontal /> {t("Send")}
          </Button>
        </div>
      </form>
      {linkOpen && (
        <LinkDialog
          open={linkOpen}
          onOpenChange={setLinkOpen}
          words={field.current ? text.slice(field.current.selectionStart, field.current.selectionEnd) : ""}
          onAdd={(words, url) => apply((e) => insertLink(e, words, url))}
        />
      )}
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
                  sent();
                },
              },
            )
          }
        />
      )}
    </div>
  );
}
