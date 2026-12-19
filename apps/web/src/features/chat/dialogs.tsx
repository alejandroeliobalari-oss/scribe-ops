/** Chat dialogs (docs/adr/0024): new direct message, share a shift, make or edit a channel, pinned messages. */
import { useOnline } from "@/lib/chat-live";
import { useId, useState } from "react";
import { useNavigate } from "react-router";
import { CalendarPlus, Pin, Search } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { ChatChannelView, ChatSnooze, ClientsPage } from "@scribe-ops/shared";
import { NativeSelect } from "@/components/ui/native-select";
import { get } from "@/lib/api";
import { NoPatientInfo } from "@/components/no-patient-info";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { fmtShiftWhen, intlLocale, useLocale, useT } from "@/lib/i18n";
import { patientInfoMessage } from "@/lib/patient-info";
import { useChatActions, usePeople, usePinned, useShareable } from "./api";
import { MessageText } from "./message";

export function NewMessageDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const [q, setQ] = useState("");
  const people = usePeople(q.trim(), open);
  const actions = useChatActions();
  const navigate = useNavigate();
  const titleId = useId();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby={titleId}>
      <DialogHeader>
        <DialogTitle id={titleId}>{t("New message")}</DialogTitle>
        <DialogDescription>{t("Send a direct message to a scribe or manager.")}</DialogDescription>
      </DialogHeader>
      <div className="relative">
        <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search by name")} aria-label={t("Search by name")} className="pl-8" autoFocus />
      </div>
      <div className="-mx-2 max-h-80 overflow-y-auto">
        {people.isPending && <Skeleton className="mx-2 h-10" />}
        {people.isError && <QueryError onRetry={() => people.refetch()} />}
        {people.data?.length === 0 && <p className="px-2 py-4 text-sm">{t("No one matches that name.")}</p>}
        <ul>
          {people.data?.map((p) => (
            <li key={p.userId}>
              <button
                type="button"
                disabled={actions.direct.isPending}
                onClick={() =>
                  actions.direct.mutate(p.userId, {
                    onSuccess: ({ id }) => {
                      onOpenChange(false);
                      navigate(`/chat/${id}`);
                    },
                  })
                }
                className="hover:bg-accent focus-visible:bg-accent flex w-full items-center gap-stack rounded-control px-2 py-2 text-left"
              >
                <Avatar name={p.name} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className="text-muted-foreground block text-xs">{t(p.role)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

export function Avatar({ name, className, userId }: { name: string; className?: string; /** Shows a green dot while they have Roster open (docs/adr/0063). */ userId?: string | null }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  const online = useOnline(userId);
  return (
    <span aria-hidden className={`bg-secondary text-secondary-foreground relative inline-flex size-9 shrink-0 items-center justify-center rounded-pill text-xs font-semibold ${className ?? ""}`}>
      {initials || "?"}
      {online && <span data-online className="bg-success ring-background absolute -right-px -bottom-px size-2.5 rounded-pill ring-2" />}
    </span>
  );
}

export function ShareShiftDialog({
  channelId,
  open,
  onOpenChange,
  onPick,
  pending,
}: {
  channelId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onPick: (shiftId: string) => void;
  pending: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const shifts = useShareable(channelId, open);
  const titleId = useId();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby={titleId}>
      <DialogHeader>
        <DialogTitle id={titleId}>{t("Share a shift")}</DialogTitle>
        <DialogDescription>{t("Post a shift as a card anyone here can pick up in one tap.")}</DialogDescription>
      </DialogHeader>
      <div className="-mx-2 max-h-96 overflow-y-auto">
        {shifts.isPending && <Skeleton className="mx-2 h-10" />}
        {shifts.isError && <QueryError onRetry={() => shifts.refetch()} />}
        {shifts.data?.length === 0 && (
          <EmptyState icon={CalendarPlus} title={t("No shifts to share")}>
            {t("Open shifts in the next 60 days, and shifts you posted for pickup, show up here.")}
          </EmptyState>
        )}
        <ul>
          {shifts.data?.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                disabled={pending}
                onClick={() => onPick(s.id)}
                className="hover:bg-accent focus-visible:bg-accent flex w-full flex-col rounded-control px-2 py-2 text-left"
              >
                <span className="text-sm font-medium tabular-nums">{fmtShiftWhen(locale, s)}</span>
                <span className="text-muted-foreground text-xs">
                  {s.providerName} · {s.siteName}
                  {s.posted ? ` · ${t("Your posted shift")}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

/** Make a topic channel, or change one (managers). */
export function ChannelDialog({ open, onOpenChange, channel }: { open: boolean; onOpenChange: (o: boolean) => void; channel?: ChatChannelView }) {
  const t = useT();
  const titleId = useId();
  const actions = useChatActions();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [name, setName] = useState(channel?.name ?? "");
  const [description, setDescription] = useState(channel?.description ?? "");
  const [managersOnly, setManagersOnly] = useState(channel?.managersOnly ?? false);
  // The client wall (docs/adr/0035): a channel can be kept to one Client's people.
  const clients = useQuery({ queryKey: ["chat", "clients"], queryFn: () => get<ClientsPage>("/api/clients/overview"), enabled: open, staleTime: 60_000 });
  const clientList = clients.data?.clients ?? [];
  const [clientId, setClientId] = useState(channel?.clientId ?? "");
  const save = channel ? actions.editChannel : actions.createChannel;
  const notYours = (save.error as { status?: number } | null)?.status === 404;
  const error =
    patientInfoMessage(save.error) ?? (notYours ? t("Choose one of your clients for this channel.") : save.error ? t("Couldn't save. Try again.") : null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const v = { name: name.trim(), description: description.trim() || null, managersOnly, clientId: clientId || null };
    if (channel) actions.editChannel.mutate({ ...v, id: channel.id }, { onSuccess: () => onOpenChange(false) });
    else
      actions.createChannel.mutate(v, {
        onSuccess: ({ id }) => {
          onOpenChange(false);
          navigate(`/chat/${id}`);
        },
      });
  };
  const archive = async () => {
    if (!channel) return;
    const ok = await confirm({
      title: t("Archive {name}?", { name: channel.name }),
      description: t("It disappears for everyone. Messages are kept but no one can see or post in it."),
      confirmLabel: t("Archive channel"),
      destructive: true,
    });
    if (ok) actions.archiveChannel.mutate(channel.id, { onSuccess: () => navigate("/chat") });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby={titleId}>
      <form onSubmit={submit} className="grid gap-group">
        <DialogHeader>
          <DialogTitle id={titleId}>{channel ? t("Channel settings") : t("Add channel")}</DialogTitle>
          <DialogDescription>{t("For a topic, like Tech support or Group events, so the home chats stay about shifts.")}</DialogDescription>
        </DialogHeader>
        <NoPatientInfo value={`${name} ${description}`} />
        <div className="grid gap-inner">
          <Label htmlFor="chat-ch-name">{t("Name")}</Label>
          <Input id="chat-ch-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required placeholder={t("Tech support")} />
        </div>
        <div className="grid gap-inner">
          <Label htmlFor="chat-ch-desc">{t("What it's for (optional)")}</Label>
          <Input id="chat-ch-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={140} placeholder={t("Ask about Epic, logins and devices")} />
        </div>
        {clientList.length > 0 && (
          <div className="grid gap-inner">
            <Label htmlFor="chat-ch-client">{t("Who's in it")}</Label>
            <NativeSelect id="chat-ch-client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
              <option value="">{t("Every client")}</option>
              {clientList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
            <p className="text-muted-foreground text-xs">{t("Scribes of other clients won't see it.")}</p>
          </div>
        )}
        <div className="flex items-start justify-between gap-group">
          <div>
            <Label htmlFor="chat-ch-mo">{t("Only managers post")}</Label>
            <p className="text-muted-foreground text-xs">{t("Scribes can read but not write. Good for event news.")}</p>
          </div>
          <Switch id="chat-ch-mo" checked={managersOnly} onCheckedChange={setManagersOnly} />
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter className="gap-stack sm:justify-between">
          {channel ? (
            <Button type="button" variant="ghost" className="text-destructive" onClick={archive}>
              {t("Archive channel")}
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" loading={save.isPending} disabled={!name.trim()}>
            {channel ? t("Save") : t("Add channel")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

export function PinnedDialog({ channel, open, onOpenChange }: { channel: ChatChannelView; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const titleId = useId();
  const pinned = usePinned(channel.id, open);
  const actions = useChatActions(channel.id);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby={titleId}>
      <DialogHeader>
        <DialogTitle id={titleId}>{t("Pinned in {name}", { name: channel.name })}</DialogTitle>
      </DialogHeader>
      <div className="-mx-1 max-h-[60svh] space-y-2 overflow-y-auto px-1">
        {pinned.isPending && <Skeleton className="h-16" />}
        {pinned.data?.length === 0 && <EmptyState icon={Pin} title={t("No pinned messages")} />}
        {pinned.data?.map((m) => (
          <div key={m.id} className="bg-muted/50 rounded-card border p-3">
            <p className="text-muted-foreground mb-1 text-xs font-medium">{m.authorName}</p>
            {m.body && <MessageText text={m.body} className="text-sm" />}
            {channel.canModerate && (
              <div className="mt-2 flex justify-end">
                <Button size="sm" variant="ghost" onClick={() => actions.pin.mutate({ id: m.id, pinned: false })} loading={actions.pin.isPending && actions.pin.variables?.id === m.id}>
                  {t("Unpin")}
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t("Close")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

const SNOOZE_CHOICES: { snooze: Exclude<ChatSnooze, "off">; label: string }[] = [
  { snooze: "1h", label: "1 hour" },
  { snooze: "8h", label: "8 hours" },
  { snooze: "24h", label: "24 hours" },
  { snooze: "always", label: "Always (until I turn alerts back on)" },
];

/** "Snoozed until 3:40 PM" / "Snoozed until Fri 9:15 AM" / "Snoozed". */
export function snoozeLabel(c: Pick<ChatChannelView, "muted" | "snoozedUntil">, locale: string, now: Date = new Date()): string | null {
  if (!c.muted) return null;
  if (!c.snoozedUntil) return "Snoozed";
  const end = new Date(c.snoozedUntil);
  const sameDay = end.toDateString() === now.toDateString();
  const time = end.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  return `Snoozed until ${sameDay ? time : `${end.toLocaleDateString(locale, { weekday: "short" })} ${time}`}`;
}

/** "3:40 PM" today, else "Fri", for the chat list. */
export function snoozeUntilShort(iso: string, locale: string, now: Date = new Date()): string {
  const end = new Date(iso);
  return end.toDateString() === now.toDateString() ? end.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }) : end.toLocaleDateString(locale, { weekday: "short" });
}

/** Snooze a chat's alerts for a while or for good; @mentions can still come through (inbox #53). */
export function SnoozeDialog({ channel, open, onOpenChange }: { channel: ChatChannelView; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const locale = useLocale();
  const titleId = useId();
  const actions = useChatActions(channel.id);
  const mute = actions.mute;
  const status = snoozeLabel(channel, intlLocale(locale));
  const choose = (snooze: ChatSnooze) => mute.mutate({ id: channel.id, snooze }, { onSuccess: () => onOpenChange(false) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby={titleId}>
      <DialogHeader>
        <DialogTitle id={titleId}>{t("Snooze alerts")}</DialogTitle>
        <DialogDescription>
          {status ? t(status) : t("No alerts for new messages in {name}. Unread counts still go up.", { name: channel.name })}
        </DialogDescription>
      </DialogHeader>
      {channel.kind === "announcements" && <p className="text-muted-foreground text-xs">{t("Announcements may be urgent.")}</p>}
      <div className="grid gap-stack" role="group" aria-label={t("Snooze for")}>
        {SNOOZE_CHOICES.map((o) => (
          <Button
            key={o.snooze}
            variant="outline"
            className="h-11 justify-start"
            onClick={() => choose(o.snooze)}
            loading={mute.isPending && mute.variables?.snooze === o.snooze}
            disabled={mute.isPending}
          >
            {t(o.label)}
          </Button>
        ))}
      </div>
      {channel.kind !== "direct" && (
        <div className="flex min-h-11 items-center justify-between gap-stack rounded-control border px-3 py-2">
          <Label htmlFor={`${titleId}-mentions`} className="text-sm font-normal">
            {t("Still alert me when I'm @mentioned")}
          </Label>
          <Switch
            id={`${titleId}-mentions`}
            checked={channel.mentionsThrough}
            onCheckedChange={(v) => mute.mutate({ id: channel.id, mentions: v })}
            disabled={mute.isPending}
          />
        </div>
      )}
      {mute.isError && (
        <Alert variant="destructive">
          <AlertDescription>{t("Couldn't save. Check your connection and try again.")}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        {channel.muted && (
          <Button variant="secondary" onClick={() => choose("off")} disabled={mute.isPending}>
            {t("Turn alerts back on")}
          </Button>
        )}
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t("Close")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** Snooze every chat for a while from the chat list; @mentions still alert where that's on (inbox #53). */
export function SnoozeAllDialog({ channels, open, onOpenChange }: { channels: ChatChannelView[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const titleId = useId();
  const snoozeAll = useChatActions().snoozeAll;
  const timed = channels.some((c) => c.muted && c.snoozedUntil);
  const choose = (snooze: "1h" | "8h" | "24h" | "off") => snoozeAll.mutate(snooze, { onSuccess: () => onOpenChange(false) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby={titleId}>
      <DialogHeader>
        <DialogTitle id={titleId}>{t("Snooze all chats")}</DialogTitle>
        <DialogDescription>{t("No alerts for new messages in any chat. @mentions still alert you, and chats you snoozed for good stay snoozed.")}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-stack" role="group" aria-label={t("Snooze all for")}>
        {(["1h", "8h", "24h"] as const).map((s) => (
          <Button key={s} variant="outline" className="h-11 justify-start" onClick={() => choose(s)} loading={snoozeAll.isPending && snoozeAll.variables === s} disabled={snoozeAll.isPending}>
            {t(SNOOZE_CHOICES.find((o) => o.snooze === s)!.label)}
          </Button>
        ))}
      </div>
      {snoozeAll.isError && (
        <Alert variant="destructive">
          <AlertDescription>{t("Couldn't save. Check your connection and try again.")}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        {timed && (
          <Button variant="secondary" onClick={() => choose("off")} disabled={snoozeAll.isPending}>
            {t("Turn alerts back on")}
          </Button>
        )}
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t("Close")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
