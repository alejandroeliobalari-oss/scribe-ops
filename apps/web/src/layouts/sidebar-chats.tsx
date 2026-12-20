/**
 * Chats in the sidebar (B4, hybrid look, Ale 2026-12-19): under Messages > Chat, the channels and
 * direct messages you'd reach for, Slack-style. Unread ones are bold with a teal count; the one
 * you're in is selected. Computers only: the tablet rail and the phone have the Chat page itself.
 *
 * Which chats: every channel (non-direct) with something unread or that you're in, then the rest
 * of the channels up to CHANNELS_SHOWN, then direct messages with something unread or open now.
 * "All chats" opens the Chat page. Rows reuse the sidebar's React Bits Pro nav item (docs/adr/0054).
 */
import { Link, useLocation } from "react-router";
import { Hash, Hospital, Lock, Megaphone, MessageCircle } from "lucide-react";
import { sortChannels, type ChatChannelView } from "@scribe-ops/shared";
import { navItem } from "@/components/ui/pro";
import { useChannels } from "@/features/chat/api";
import { cn } from "@/lib/utils";
import { Avatar } from "./account-menu";

/** Quiet channels listed besides unread ones; more sit behind "All chats". */
export const CHANNELS_SHOWN = 4;

/** The chats the sidebar lists, in order. */
export function sidebarChats(all: ChatChannelView[], openId: string | null): ChatChannelView[] {
  const loud = (c: ChatChannelView) => (c.unread > 0 && !c.muted) || c.id === openId;
  const rooms = sortChannels(all.filter((c) => c.kind !== "direct"));
  const quiet = rooms.filter((c) => !loud(c)).slice(0, CHANNELS_SHOWN);
  const direct = all.filter((c) => c.kind === "direct" && loud(c)).sort((a, b) => (b.lastMessage?.at ?? "").localeCompare(a.lastMessage?.at ?? ""));
  return [...rooms.filter((c) => loud(c) || quiet.includes(c)), ...direct];
}

/** Unread count in Roster's teal (chat), apart from the amber "needs you" counts. */
export function ChatCount({ n, className }: { n: number; className?: string }) {
  if (!n) return null;
  return (
    <span className={cn("bg-brand text-brand-foreground inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-pill px-1.5 text-xs leading-none font-semibold tabular-nums", className)}>
      {n > 99 ? "99+" : n}
      <span className="sr-only"> unread</span>
    </span>
  );
}

function Glyph({ c }: { c: ChatChannelView }) {
  if (c.kind === "direct") return <Avatar name={c.name} className="size-4 text-[0.5rem]" />;
  const Icon = c.kind === "announcements" ? Megaphone : c.kind === "everyone" ? MessageCircle : c.kind === "client" ? Hospital : c.kind === "topic" && c.managersOnly ? Lock : Hash;
  return <Icon className="text-muted-foreground size-3.5 shrink-0" aria-hidden />;
}

export function SidebarChats({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const channels = useChannels();
  const openId = pathname.startsWith("/chat/") ? pathname.slice("/chat/".length).split("/")[0]! : null;
  const list = sidebarChats(channels.data ?? [], openId);
  if (!list.length) return null;
  const more = (channels.data?.length ?? 0) > list.length;
  return (
    <ul aria-label="Chats" className="space-y-px pl-4 md:max-lg:hidden">
      {list.map((c) => {
        const active = c.id === openId;
        const unread = c.muted ? 0 : c.unread;
        return (
          <li key={c.id}>
            <Link
              to={`/chat/${c.id}`}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(navItem, "gap-stack rounded-control px-2.5 text-[0.8125rem] lg:h-7 pointer-coarse:h-11", unread > 0 && "text-foreground dark:text-foreground font-semibold", active && "selected text-foreground dark:text-foreground font-medium")}
            >
              <Glyph c={c} />
              <span className="truncate">{c.name}</span>
              <ChatCount n={unread} className="ml-auto" />
            </Link>
          </li>
        );
      })}
      {more && (
        <li>
          <Link to="/chat" onClick={onNavigate} className={cn(navItem, "text-muted-foreground gap-stack rounded-control px-2.5 text-[0.8125rem] lg:h-7 pointer-coarse:h-11")}>
            All chats
          </Link>
        </li>
      )}
    </ul>
  );
}
