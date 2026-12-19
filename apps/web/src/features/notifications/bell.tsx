/**
 * The bell: notifications for managers and Scribes. Live sync refetches on every
 * "notification" event; each user only ever loads their own. The same notifications go out as
 * phone push, email or texts per each user's notification settings (gear icon, docs/adr/0013),
 * and the unread count shows on the installed app's icon.
 *
 * W3 (SHL10): an inbox with two tabs, "Needs you" (approve or deny, urgent) and "Updates", grouped
 * by day, with Mark all read. The account menu opens its settings directly.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Check, CheckCheck, Settings2, X } from "lucide-react";
import type { NotificationAction, NotificationList, NotificationView } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/empty-state";
import { timeAgo } from "@/components/assistant/api";
import { useToast } from "@/components/toast";
import { ApiError, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { itemRowInteractive, menuLabel, text1, text2, text3, typeBodySm, typeCaption } from "@/components/ui/pro";
import { formatDate } from "@/lib/format";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { onShellOpen } from "@/layouts/shell-events";
import { NotificationPrefsPanel } from "./prefs";
import { setBadge } from "./push";

export const useNotifications = () =>
  useQuery({ queryKey: liveKey("notification", "mine"), queryFn: () => get<NotificationList>("/api/notifications"), refetchInterval: 5 * 60_000 });

export function NotificationBell({ className }: { className?: string }) {
  const q = useNotifications();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const unread = q.data?.unread ?? 0;
  // Badge on the installed app's icon (MOB5).
  useEffect(() => {
    if (q.data) setBadge(unread);
  }, [q.data, unread]);
  // "Notification settings" in the account menu. The shell has two bells (rail and header); only
  // the one on screen answers.
  const [self, setSelf] = useState<HTMLButtonElement | null>(null);
  useEffect(
    () =>
      onShellOpen((o) => {
        if (o !== "notification-settings" || !self || self.offsetParent === null) return;
        setSettings(true);
        setOpen(true);
      }),
    [self],
  );
  return (
    <>
      <Button
        ref={setSelf}
        variant="ghost"
        size="icon-sm"
        className={cn("relative", className)}
        onClick={() => setOpen(true)}
        // The label repeats the badge exactly ("9+"), so speech input users can say what they see.
        aria-label={unread ? `Notifications, ${unread > 9 ? "9+" : unread} unread` : "Notifications"}
        title="Notifications"
      >
        <Bell />
        {unread > 0 && (
          <span className="bg-warning-foreground absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-pill px-1 text-xs leading-none font-semibold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          if (!v) setSettings(false);
        }}
        aria-label={settings ? "Notification settings" : "Notifications"}
        className="sm:max-w-md"
      >
        {settings ? (
          <NotificationPrefsPanel />
        ) : (
          <NotificationPanel items={q.data?.items ?? []} unread={unread} onClose={() => setOpen(false)} onSettings={() => setSettings(true)} />
        )}
      </Dialog>
    </>
  );
}

/** Needs a decision or is urgent: the "Needs you" tab. */
const needsYou = (n: NotificationView) => !!n.actions?.length || (!!n.urgent && !n.readAt);

/** "Today", "Yesterday", or "Mon, Dec 15", in this device's time. */
function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const ymd = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (ymd(d) === ymd(now)) return "Today";
  if (ymd(d) === ymd(y)) return "Yesterday";
  return formatDate(ymd(d));
}

function NotificationPanel({ items, unread, onClose, onSettings }: { items: NotificationView[]; unread: number; onClose: () => void; onSettings: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const refresh = () => qc.invalidateQueries({ queryKey: ["notification"] });
  const readAll = useMutation({ mutationFn: () => post("/api/notifications/read"), onSettled: refresh });
  const readOne = useMutation({ mutationFn: (id: string) => post(`/api/notifications/${id}/read`), onSettled: refresh });
  const open = (n: NotificationView) => {
    if (!n.readAt) readOne.mutate(n.id);
    onClose();
    if (n.link) navigate(n.link);
  };
  const mine = useMemo(() => items.filter(needsYou), [items]);
  const updates = useMemo(() => items.filter((n) => !needsYou(n)), [items]);
  const [tab, setTab] = useState(() => (mine.length ? "needs" : "updates"));
  const list = (rows: NotificationView[], empty: React.ReactNode) => {
    if (!rows.length) return empty;
    const days: { label: string; rows: NotificationView[] }[] = [];
    for (const n of rows) {
      const label = dayLabel(n.createdAt);
      const last = days[days.length - 1];
      if (last?.label === label) last.rows.push(n);
      else days.push({ label, rows: [n] });
    }
    return (
      <div className="-mx-2 max-h-[55svh] overflow-y-auto" tabIndex={0} role="region" aria-label="Notifications list">
        {days.map((d) => (
          <section key={d.label} aria-label={d.label}>
            <h3 className={cn(menuLabel, "bg-white dark:bg-neutral-900 sticky top-0 px-2")}>{d.label}</h3>
            <ul className="divide-y">
              {d.rows.map((n) => (
                <li key={n.id}>
                  {n.actions?.length ? <ActionRow n={n} /> : null}
                  <button
                    type="button"
                    onClick={() => open(n)}
                    className={cn(itemRowInteractive, "focus-visible:bg-neutral-900/5 dark:focus-visible:bg-neutral-100/5 flex w-full gap-stack rounded-control px-2 py-2.5 text-left")}
                  >
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-pill", n.readAt ? "bg-transparent" : "bg-primary")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-[14px]/[20px]", text1, !n.readAt && "font-[450]")}>
                        {n.urgent && <span className="text-warning-foreground mr-1 text-xs font-semibold">Urgent</span>}
                        {n.title}
                      </span>
                      {n.body && <span className={cn(typeBodySm, text2, "block")}>{n.body}</span>}
                      <span className={cn(typeCaption, text3, "block")}>{timeAgo(n.createdAt)}</span>
                    </span>
                    {!n.readAt && <span className="sr-only">Unread</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  };
  return (
    <div className="space-y-3">
      <DialogHeader>
        <DialogTitle>Notifications</DialogTitle>
        <DialogDescription>{unread ? `${unread} unread` : "You're all caught up."}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap gap-stack">
        {unread > 0 && (
          <Button variant="outline" size="sm" onClick={() => readAll.mutate()} disabled={readAll.isPending}>
            <CheckCheck /> Mark all read
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={onSettings}>
          <Settings2 /> Notification settings
        </Button>
      </div>
      {items.length === 0 ? (
        <EmptyState icon={Bell} title="No notifications yet">
          Pickup requests, posted shifts, time-off requests and schedule changes show up here.
        </EmptyState>
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList aria-label="Notifications">
            <TabsTrigger value="needs">
              Needs you {mine.length > 0 && <TabsCount>{mine.length}</TabsCount>}
            </TabsTrigger>
            <TabsTrigger value="updates">
              Updates {updates.some((n) => !n.readAt) && <TabsCount>{updates.filter((n) => !n.readAt).length}</TabsCount>}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="needs">
            {list(mine, <EmptyState size="compact" icon={CheckCheck} title="No requests waiting." />)}
          </TabsContent>
          <TabsContent value="updates">
            {list(updates, <EmptyState size="compact" icon={Bell} title="No updates." />)}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

/** Approve/Deny buttons on a notification (MOB1): the same endpoints the Open Shifts page uses. */
function ActionRow({ n }: { n: NotificationView }) {
  const qc = useQueryClient();
  const toast = useToast();
  const act = useMutation({
    mutationFn: async (a: NotificationAction) => {
      await post(a.path);
      await post(`/api/notifications/${n.id}/handled`);
      return a;
    },
    onSuccess: (a) => toast(a.action === "approve" ? (a.title === "OK" ? "OK'd." : "Approved.") : "Denied."),
    onError: async (e) => {
      // Someone else already handled it: drop the buttons so they don't linger.
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) {
        await post(`/api/notifications/${n.id}/handled`).catch(() => undefined);
        toast("Someone already decided that one.", "error");
      } else toast("Couldn't do that. Try again.", "error");
    },
    onSettled: () => {
      // Every list an approval can change (pickups, swaps, time cards, time off, call-outs).
      for (const k of ["notification", "shift_request", "shift", "time_card", "time_off", "coverage"]) qc.invalidateQueries({ queryKey: [k] });
    },
  });
  return (
    <div className="float-right flex gap-inner py-2 pl-2">
      {n.actions!.map((a) => (
        <Button
          key={a.action}
          size="sm"
          variant={a.action === "approve" ? "default" : "outline"}
          onClick={() => act.mutate(a)}
          disabled={act.isPending}
          aria-label={`${a.title}: ${n.title}`}
        >
          {a.action === "approve" ? <Check /> : <X />} {a.title}
        </Button>
      ))}
    </div>
  );
}
