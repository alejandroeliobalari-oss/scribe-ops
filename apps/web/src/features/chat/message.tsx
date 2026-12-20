/** One chat message (docs/adr/0024): a bubble, an Open Shift card, or a removed placeholder. */
import { useState } from "react";
import { AlertCircle, Clock, EyeOff, MoreHorizontal, Pin, PinOff, RotateCw, Trash2 } from "lucide-react";
import type { ChatChannelView, ChatMessageView } from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { intlLocale, useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ShiftCard } from "./shift-card";
import { useChatActions } from "./api";
import { Avatar } from "./dialogs";
import type { OutboxItem } from "./outbox";
import { dateFormat } from "@scribe-ops/shared";

/** Text with web links made tappable; everything else stays plain text. */
export function MessageText({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(https?:\/\/[^\s<]+)/g);
  return (
    <p className={cn("break-words whitespace-pre-wrap", className)}>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
            {p}
          </a>
        ) : (
          p
        ),
      )}
    </p>
  );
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
  const [menu, setMenu] = useState(false);
  const removed = !!m.removedBy;
  const canRemove = !pending && !removed && (m.mine || channel.canModerate) && m.authorRole !== "system";
  const canPin = !removed && channel.canModerate && !!m.body && !pending;
  const canUnread = !pending && !m.mine && m.seq > 0;
  const system = m.authorRole === "system";
  const mine = m.mine;
  // CHT5: in group chats other people's runs start with their initials; yours sit on the right.
  const gutter = !mine && channel.kind !== "direct";

  const remove = async () => {
    setMenu(false);
    const ok = await confirm({
      title: mine ? t("Remove your message?") : t("Remove {name}'s message?", { name: m.authorName }),
      description: mine ? t("Everyone will see that a message was removed.") : t("Everyone will see it was removed by a manager. This is noted in Activity."),
      confirmLabel: t("Remove message"),
      destructive: true,
    });
    if (ok) actions.remove.mutate(m.id);
  };

  return (
    <div className={cn("group flex flex-col", mine ? "items-end" : "items-start", showAuthor ? "mt-3" : "mt-0.5")}>
      {showAuthor && gutter && (
        <p className="text-muted-foreground mb-0.5 pl-10 text-xs font-medium">
          {system ? t("Roster") : m.authorName}
          {m.authorRole === "manager" && <span className="text-info-foreground ml-1.5">{t("Manager")}</span>}
        </p>
      )}
      <div className={cn("flex max-w-[85%] items-end gap-inner md:max-w-[75%]", mine && "flex-row-reverse")}>
        {gutter && (showAuthor ? <Avatar name={system ? "Roster" : m.authorName} className="mb-5 size-8" /> : <span aria-hidden className="w-8 shrink-0" />)}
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
                  <MessageText text={m.body} />
                </div>
              )}
              {m.shift && <div className={cn(m.body && "mt-1")}>{<ShiftCard shift={m.shift} scribe={scribe} />}</div>}
            </>
          )}
          <p className={cn("text-muted-foreground mt-0.5 flex items-center gap-inner px-1 text-xs", mine && "justify-end")}>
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
        {(canRemove || canPin || canUnread) && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground mb-4 size-7 opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
            aria-label={t("Message options")}
            aria-expanded={menu}
            onClick={() => setMenu((v) => !v)}
          >
            <MoreHorizontal />
          </Button>
        )}
      </div>
      {menu && (
        <div className="mt-1 flex gap-inner" role="group" aria-label={t("Message options")}>
          {canPin && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setMenu(false);
                actions.pin.mutate({ id: m.id, pinned: !m.pinnedAt });
              }}
            >
              {m.pinnedAt ? <PinOff /> : <Pin />} {m.pinnedAt ? t("Unpin") : t("Pin")}
            </Button>
          )}
          {canUnread && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setMenu(false);
                actions.unread.mutate({ id: channel.id, seq: m.seq });
              }}
            >
              <EyeOff /> {t("Mark unread")}
            </Button>
          )}
          {canRemove && (
            <Button size="sm" variant="outline" className="text-destructive" onClick={remove}>
              <Trash2 /> {t("Remove")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
