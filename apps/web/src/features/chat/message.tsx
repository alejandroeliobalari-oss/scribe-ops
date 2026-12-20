/** One chat message (docs/adr/0024): a bubble, an Open Shift card, or a removed placeholder. */
import { AlertCircle, Bookmark, BookmarkCheck, Clock, Copy, EyeOff, Pin, PinOff, RotateCw, Trash2, type LucideIcon } from "lucide-react";
import type { ChatChannelView, ChatMessageView } from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useToast } from "@/components/toast";
import { ChatText } from "./format";
import { intlLocale, useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ShiftCard } from "./shift-card";
import { useChatActions } from "./api";
import { Avatar } from "./dialogs";
import type { OutboxItem } from "./outbox";
import { dateFormat } from "@scribe-ops/shared";

/** A message's words with its formatting (docs/adr/0063). Kept under the old name for older callers. */
export function MessageText({ text, className }: { text: string; className?: string }) {
  return <ChatText text={text} className={className} />;
}

export function timeOf(locale: string, iso: string): string {
  return dateFormat(intlLocale(locale as "en" | "es"), { hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function Message({
  m,
  channel,
  showAuthor,
  scribe,
  pending,
  onRetry,
  onDiscard,
}: {
  m: ChatMessageView;
  channel: ChatChannelView;
  /** First message in a run by the same person. */
  showAuthor: boolean;
  scribe: boolean;
  /** Still waiting for the server (docs/adr/0060): shown at once, marked Sending or Not sent. */
  pending?: OutboxItem;
  onRetry?: () => void;
  onDiscard?: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const confirm = useConfirm();
  const actions = useChatActions(channel.id);
  const toast = useToast();
  const removed = !!m.removedBy;
  const canRemove = !pending && !removed && (m.mine || channel.canModerate) && m.authorRole !== "system";
  const canPin = !removed && channel.canModerate && !!m.body && !pending;
  const canUnread = !pending && !m.mine && m.seq > 0;
  const canSave = !pending && !removed && m.seq > 0;
  const system = m.authorRole === "system";
  const mine = m.mine;
  // CHT5: in group chats other people's runs start with their initials; yours sit on the right.
  const gutter = !mine && channel.kind !== "direct";

  const remove = async () => {
    const ok = await confirm({
      title: mine ? t("Remove your message?") : t("Remove {name}'s message?", { name: m.authorName }),
      description: mine ? t("Everyone will see that a message was removed.") : t("Everyone will see it was removed by a manager. This is noted in Activity."),
      confirmLabel: t("Remove message"),
      destructive: true,
    });
    if (ok) actions.remove.mutate(m.id);
  };
  const copy = () => {
    void navigator.clipboard?.writeText(m.body ?? "").then(
      () => toast(t("Copied")),
      () => toast(t("Couldn't copy"), "error"),
    );
  };

  // The hover toolbar (Slack habit, hybrid look): the everyday actions as icons, the rest under ⋯.
  // On phones (no hover) every action is in the ⋯ menu. Threads and reactions add theirs to `quick`.
  const quick: MessageAction[] = ([
    canSave && { id: "save", label: m.saved ? t("Remove from saved") : t("Save for later"), icon: m.saved ? BookmarkCheck : Bookmark, run: () => actions.save.mutate({ id: m.id, channelId: channel.id, saved: !m.saved }), pressed: !!m.saved },
    !removed && !pending && !!m.body && { id: "copy", label: t("Copy text"), icon: Copy, run: copy },
  ] as (MessageAction | false)[]).filter((a): a is MessageAction => !!a);
  const more: MessageAction[] = ([
    canUnread && { id: "unread", label: t("Mark unread"), icon: EyeOff, run: () => actions.unread.mutate({ id: channel.id, seq: m.seq }) },
    canPin && { id: "pin", label: m.pinnedAt ? t("Unpin") : t("Pin"), icon: m.pinnedAt ? PinOff : Pin, run: () => actions.pin.mutate({ id: m.id, pinned: !m.pinnedAt }) },
    canRemove && { id: "remove", label: t("Remove"), icon: Trash2, run: () => void remove(), destructive: true },
  ] as (MessageAction | false)[]).filter((a): a is MessageAction => !!a);
  const all = [...quick, ...more];

  return (
    <div className={cn("group flex flex-col", mine ? "items-end" : "items-start", showAuthor ? "mt-3" : "mt-0.5")}>
      {showAuthor && gutter && (
        <p className="text-muted-foreground mb-0.5 pl-10 text-xs font-medium">
          {system ? t("Roster") : m.authorName}
          {m.authorRole === "manager" && <span className="text-info-foreground ml-1.5">{t("Manager")}</span>}
        </p>
      )}
      <div className={cn("flex max-w-[85%] items-end gap-inner md:max-w-[75%]", mine && "flex-row-reverse")}>
        {gutter && (showAuthor ? <Avatar name={system ? "Roster" : m.authorName} userId={system ? null : m.authorUserId} className="mb-5 size-8" /> : <span aria-hidden className="w-8 shrink-0" />)}
        <div className="min-w-0">
          {removed ? (
            <p className="text-muted-foreground rounded-sheet border border-dashed px-3 py-1.5 text-sm italic">
              {m.removedBy === "manager" ? t("Removed by a manager") : t("Message removed")}
            </p>
          ) : (
            <>
              {m.body && (
                <div
                  className={cn(
                    "rounded-sheet px-3 py-1.5 text-sm",
                    mine ? "bg-primary text-primary-foreground rounded-br-md" : "bg-muted rounded-bl-md",
                    // Sending: the "Sending…" line below marks it (dimming the teal bubble dropped its text under 4.5:1).
                    pending?.state === "failed" && "ring-destructive/60 ring-2",
                    m.pinnedAt && "ring-warning/60 ring-2",
                  )}
                >
                  <ChatText text={m.body} />
                </div>
              )}
              {m.shift && <div className={cn(m.body && "mt-1")}>{<ShiftCard shift={m.shift} scribe={scribe} />}</div>}
            </>
          )}
          <p className={cn("text-muted-foreground mt-0.5 flex items-center gap-inner px-1 text-xs", mine && "justify-end")}>
            {m.saved && (
              <>
                <BookmarkCheck className="text-link size-3" aria-hidden /> <span>{t("Saved")}</span> ·
              </>
            )}
            {m.pinnedAt && (
              <>
                <Pin className="size-3" aria-hidden /> <span>{t("Pinned")}</span> ·
              </>
            )}
            {pending ? (
              pending.state === "sending" ? (
                <span className="flex items-center gap-inner" role="status">
                  <Clock className="size-3" aria-hidden /> {t("Sending…")}
                </span>
              ) : (
                <span className="text-destructive flex items-center gap-inner" role="alert">
                  <AlertCircle className="size-3" aria-hidden /> {pending.refused ? t(pending.refused) : t("Not sent")}
                </span>
              )
            ) : (
              <time dateTime={m.createdAt}>{timeOf(locale, m.createdAt)}</time>
            )}
          </p>
          {pending?.state === "failed" && (
            <p className="mt-0.5 flex justify-end gap-inner">
              {!pending.refused && (
                <Button size="sm" variant="ghost" onClick={onRetry}>
                  <RotateCw /> {t("Retry")}
                </Button>
              )}
              <Button size="sm" variant="ghost" className="text-destructive" onClick={onDiscard}>
                <Trash2 /> {t("Delete")}
              </Button>
            </p>
          )}
        </div>
        {all.length > 0 && (
          <div
            role="toolbar"
            aria-label={t("Message options")}
            className={cn(
              // Beside the bubble (outer side), so it never covers the words.
              "bg-popover hidden shrink-0 items-center gap-px self-center rounded-control border p-0.5 shadow-raised pointer-fine:flex",
              "opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100",
            )}
          >
            {quick.map((a) => (
              <Tooltip key={a.id} content={a.label}>
                <Button variant="ghost" size="icon-sm" className={cn("size-7", a.pressed && "text-link")} aria-label={a.label} aria-pressed={a.pressed} onClick={a.run}>
                  <a.icon />
                </Button>
              </Tooltip>
            ))}
            {more.length > 0 && (
              <Menu label={t("More actions")} triggerClassName="size-7" placement="bottom-end">
                <ActionItems list={more} />
              </Menu>
            )}
          </div>
        )}
        {all.length > 0 && (
          <span className="mb-4 pointer-fine:hidden">
            <Menu label={t("Message options")} placement={mine ? "bottom-end" : "bottom-start"}>
              <ActionItems list={all} />
            </Menu>
          </span>
        )}
      </div>
    </div>
  );
}

/** One action on a message: in the hover toolbar, or a row of the ⋯ menu. */
export interface MessageAction {
  id: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  destructive?: boolean;
  /** A toggle that is on, e.g. Saved. */
  pressed?: boolean;
}

function ActionItems({ list }: { list: MessageAction[] }) {
  return (
    <>
      {list.map((a, i) => (
        <span key={a.id} className="contents">
          {a.destructive && i > 0 && <MenuSeparator />}
          <MenuItem icon={a.icon} destructive={a.destructive} onSelect={a.run}>
            {a.label}
          </MenuItem>
        </span>
      ))}
    </>
  );
}
