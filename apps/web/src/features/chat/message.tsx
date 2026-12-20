/**
 * One chat message (docs/adr/0024): a bubble, an Open Shift card, or a removed placeholder.
 *
 * Threads, reactions and editing (docs/adr/0061): reactions sit under the bubble as chips (React
 * Bits Pro chip style, docs/adr/0054); "N replies" opens the thread. The hover toolbar
 * (docs/adr/0063) has React and Reply in thread with Save and Copy; Edit sits under ⋯. On phones a
 * long press or the ⋯ button opens every action. Your own words can be changed in place and show
 * "edited".
 */
import { useEffect, useRef, useState } from "react";
import { AlertCircle, Bookmark, BookmarkCheck, Clock, Copy, EyeOff, MessageSquareReply, Pencil, Pin, PinOff, RotateCw, SmilePlus, Trash2, type LucideIcon } from "lucide-react";
import { CHAT_MESSAGE_MAX, CHAT_QUICK_REACTIONS, CHAT_REACTIONS, checkPatientInfo, type ChatChannelView, type ChatMessageView, type ChatReaction } from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuSeparator, useContextMenu } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useToast } from "@/components/toast";
import { chip, chipCount } from "@/components/ui/pro";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useMe } from "@/lib/auth";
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
  onOpenThread,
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
  /** Open this message's thread. Not given inside a thread (threads are one level). */
  onOpenThread?: (m: ChatMessageView) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const confirm = useConfirm();
  const actions = useChatActions(channel.id);
  const [editing, setEditing] = useState(false);
  const toast = useToast();
  const removed = !!m.removedBy;
  const system = m.authorRole === "system";
  const sent = !pending && m.seq > 0;
  const canRemove = sent && !removed && (m.mine || channel.canModerate) && !system;
  const canPin = sent && !removed && channel.canModerate && !!m.body && !m.parentId;
  const canUnread = sent && !m.mine && !m.parentId;
  const canEdit = sent && !removed && m.mine && !!m.body && channel.canPost;
  const canReact = sent && !removed;
  const canReply = sent && !!onOpenThread && !m.parentId;
  const canSave = sent && !removed;
  const mine = m.mine;
  // CHT5: in group chats other people's runs start with their initials; yours sit on the right.
  const gutter = !mine && channel.kind !== "direct";
  const longPress = useContextMenu();

  const react = (emoji: string, on: boolean) => actions.react.mutate({ message: m, emoji, on });
  const remove = async () => {
    const ok = await confirm({
      title: mine ? t("Remove your message?") : t("Remove {name}'s message?", { name: m.authorName }),
      description: mine ? t("Everyone will see that a message was removed.") : t("Everyone will see it was removed by a manager. This is noted in Activity."),
      confirmLabel: t("Remove message"),
      destructive: true,
    });
    if (ok) actions.remove.mutate(m);
  };
  const copy = () => {
    void navigator.clipboard?.writeText(m.body ?? "").then(
      () => toast(t("Copied")),
      () => toast(t("Couldn't copy"), "error"),
    );
  };

  // The hover toolbar (Slack habit, hybrid look): the everyday actions as icons, the rest under ⋯.
  // On phones (no hover) every action is in the ⋯ menu, and a long press opens it too.
  const quick: MessageAction[] = ([
    canReply && { id: "reply", label: t("Reply in thread"), icon: MessageSquareReply, run: () => onOpenThread!(m) },
    canSave && { id: "save", label: m.saved ? t("Remove from saved") : t("Save for later"), icon: m.saved ? BookmarkCheck : Bookmark, run: () => actions.save.mutate({ id: m.id, channelId: channel.id, saved: !m.saved }), pressed: !!m.saved },
    !removed && !pending && !!m.body && { id: "copy", label: t("Copy text"), icon: Copy, run: copy },
  ] as (MessageAction | false)[]).filter((a): a is MessageAction => !!a);
  const more: MessageAction[] = ([
    canEdit && { id: "edit", label: t("Edit message"), icon: Pencil, run: () => setEditing(true) },
    canUnread && { id: "unread", label: t("Mark unread"), icon: EyeOff, run: () => actions.unread.mutate({ id: channel.id, seq: m.seq }) },
    canPin && { id: "pin", label: m.pinnedAt ? t("Unpin") : t("Pin"), icon: m.pinnedAt ? PinOff : Pin, run: () => actions.pin.mutate({ id: m.id, pinned: !m.pinnedAt }) },
    canRemove && { id: "remove", label: mine ? t("Delete message") : t("Remove message"), icon: Trash2, run: () => void remove(), destructive: true },
  ] as (MessageAction | false)[]).filter((a): a is MessageAction => !!a);
  const all = [...quick, ...more];
  const anyAction = canReact || all.length > 0;
  /** The phone menu (⋯ or long press): a row of quick reactions, then every action. */
  const phoneItems = (
    <>
      {canReact && (
        <div className="flex gap-0.5 px-1 pb-1" role="group" aria-label={t("React")}>
          {CHAT_REACTIONS.slice(0, CHAT_QUICK_REACTIONS).map((e) => {
            const on = !m.reactions.find((r) => r.emoji === e)?.mine;
            return (
              <MenuItem key={e} onSelect={() => react(e, on)} className="size-9 flex-none justify-center p-0 text-lg">
                <span aria-label={on ? t("React with {emoji}", { emoji: e }) : t("Take away {emoji}", { emoji: e })}>{e}</span>
              </MenuItem>
            );
          })}
        </div>
      )}
      <ActionItems list={all} />
    </>
  );

  return (
    <div className={cn("group/msg relative flex flex-col", mine ? "items-end" : "items-start", showAuthor ? "mt-3" : "mt-0.5")}>
      {showAuthor && gutter && (
        <p className="text-muted-foreground mb-0.5 pl-10 text-xs font-medium">
          {system ? t("Roster") : m.authorName}
          {m.authorRole === "manager" && <span className="text-info-foreground ml-1.5">{t("Manager")}</span>}
        </p>
      )}
      <div className={cn("flex max-w-[85%] items-start gap-inner md:max-w-[75%]", mine && "flex-row-reverse", editing && "w-full max-w-full md:max-w-[75%]")}>
        {gutter && (showAuthor ? <Avatar name={system ? "Roster" : m.authorName} userId={system ? null : m.authorUserId} className="size-8" /> : <span aria-hidden className="w-8 shrink-0" />)}
        <div className={cn("min-w-0", editing && "flex-1")}>
          {removed ? (
            <p className="text-muted-foreground rounded-sheet border border-dashed px-3 py-1.5 text-sm italic">
              {m.removedBy === "manager" ? t("Removed by a manager") : t("Message removed")}
            </p>
          ) : editing ? (
            <EditBox m={m} onDone={() => setEditing(false)} />
          ) : (
            <div {...(anyAction ? longPress.handlers : {})}>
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
            </div>
          )}
          {!removed && m.reactions.length > 0 && <Reactions list={m.reactions} mine={mine} canReact={canReact} onToggle={react} />}
          {canReply && m.replyCount > 0 && (
            <button
              type="button"
              onClick={() => onOpenThread!(m)}
              className={cn("hover:bg-accent text-link mt-1 flex items-center gap-inner rounded-control px-1.5 py-0.5 text-xs font-semibold pointer-coarse:min-h-11", mine && "ml-auto")}
            >
              <MessageSquareReply className="size-3.5" aria-hidden />
              {m.replyCount === 1 ? t("1 reply") : t("{n} replies", { n: m.replyCount })}
              {m.lastReplyAt && <span className="text-muted-foreground font-normal">· {t("Last reply {time}", { time: timeOf(locale, m.lastReplyAt) })}</span>}
            </button>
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
              <>
                <time dateTime={m.createdAt}>{timeOf(locale, m.createdAt)}</time>
                {m.editedAt && !removed && <span title={t("Edited {time}", { time: timeOf(locale, m.editedAt) })}>· {t("edited")}</span>}
              </>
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
        {anyAction && !editing && (
          <div
            role="toolbar"
            aria-label={t("Message options")}
            className={cn(
              // Beside the bubble (outer side), so it never covers the words.
              "bg-popover hidden shrink-0 items-center gap-px rounded-control border p-0.5 shadow-raised pointer-fine:flex",
              "opacity-0 transition-opacity group-hover/msg:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100",
            )}
          >
            {canReact && <ReactionPicker m={m} onPick={react} />}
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
        {anyAction && !editing && (
          <span className="pointer-fine:hidden">
            <Menu label={t("Message options")} placement={mine ? "bottom-end" : "bottom-start"}>
              {phoneItems}
            </Menu>
          </span>
        )}
      </div>
      {anyAction && (
        <Menu ref={longPress.ref} label={t("Message options")} trigger={null}>
          {phoneItems}
        </Menu>
      )}
    </div>
  );
}

/** Reaction chips under a message: tap one to add or take away yours. */
function Reactions({ list, mine, canReact, onToggle }: { list: ChatReaction[]; mine: boolean; canReact: boolean; onToggle: (emoji: string, on: boolean) => void }) {
  const t = useT();
  const me = useMe();
  return (
    <ul className={cn("mt-1 flex flex-wrap gap-1", mine && "justify-end")} aria-label={t("Reactions")}>
      {list.map((r) => {
        const others = r.names.filter((n) => n !== me.name);
        const who = r.mine ? [t("You"), ...others] : r.names;
        const more = r.count - who.length;
        const label = more > 0 ? t("{names} and {n} more reacted with {emoji}", { names: who.join(", "), n: more, emoji: r.emoji }) : t("{names} reacted with {emoji}", { names: who.join(", "), emoji: r.emoji });
        return (
          <li key={r.emoji}>
            <button
              type="button"
              disabled={!canReact}
              aria-pressed={r.mine}
              // The visible "👍 2" first, so a voice command can name it (WCAG 2.5.3).
              aria-label={`${r.emoji} ${r.count}: ${label}`}
              title={label}
              onClick={() => onToggle(r.emoji, !r.mine)}
              className={cn(chip, "h-7 gap-1 rounded-pill px-2 text-sm pointer-coarse:h-9", r.mine && "border-brand bg-brand/10 text-foreground dark:bg-brand/20")}
            >
              <span>{r.emoji}</span> <span className={cn(chipCount, "tabular-nums")}>{r.count}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The add-a-reaction button: every reaction in a small grid (the set is fixed, docs/adr/0061). */
function ReactionPicker({ m, onPick, className }: { m: ChatMessageView; onPick: (emoji: string, on: boolean) => void; className?: string }) {
  const t = useT();
  return (
    <Menu label={t("Add a reaction")} placement="bottom-end" triggerClassName={cn("size-7 border-0 bg-transparent px-0 shadow-none", className)} trigger={<SmilePlus className="size-4" aria-label={t("Add a reaction")} />}>
      <div className="grid grid-cols-4 gap-0.5">
        {CHAT_REACTIONS.map((e) => {
          const on = !m.reactions.find((r) => r.emoji === e)?.mine;
          return (
            <MenuItem key={e} onSelect={() => onPick(e, on)} className={cn("size-10 justify-center p-0 text-xl", !on && "bg-brand/10")}>
              <span aria-label={on ? t("React with {emoji}", { emoji: e }) : t("Take away {emoji}", { emoji: e })}>{e}</span>
            </MenuItem>
          );
        })}
      </div>
    </Menu>
  );
}

/** Change your own message in place. Enter saves, Esc cancels (keyboards); buttons for everyone. */
function EditBox({ m, onDone }: { m: ChatMessageView; onDone: () => void }) {
  const t = useT();
  const actions = useChatActions(m.channelId);
  const [text, setText] = useState(m.body ?? "");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const blocked = checkPatientInfo(text).some((f) => f.severity === "block");
  const save = () => {
    const body = text.trim();
    if (!body || blocked) return;
    if (body !== m.body) actions.edit.mutate({ message: m, body });
    onDone();
  };
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <textarea
        ref={field}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onDone();
          } else if (e.key === "Enter" && !e.shiftKey && !window.matchMedia?.("(pointer: coarse)").matches) {
            e.preventDefault();
            save();
          }
        }}
        maxLength={CHAT_MESSAGE_MAX}
        aria-label={t("Edit message")}
        aria-invalid={blocked || undefined}
        className="bg-card focus-visible:border-ring field-sizing-content block max-h-[calc(8lh+1rem)] min-h-11 w-full resize-none rounded-sheet border px-3 py-2 text-base outline-none md:text-sm"
      />
      {text && <NoPatientInfo value={text} />}
      <div className="flex justify-end gap-inner">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          {t("Cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={!text.trim() || blocked}>
          {t("Save")}
        </Button>
      </div>
    </form>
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
