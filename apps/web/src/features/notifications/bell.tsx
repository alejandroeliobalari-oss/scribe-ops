/**
 * The bell: notifications for managers and Scribes. Live sync refetches on every
 * "notification" event; each user only ever loads their own. The same notifications go out as
 * phone push, email or texts per each user's notification settings (gear icon, docs/adr/0013),
 * and the unread count shows on the installed app's icon.
 */
import { useEffect, useState } from "react";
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
  return (
    <>
      <Button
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
          <span className="bg-destructive absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[0.625rem] leading-none font-semibold text-white">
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
  return (
    <div className="space-y-3">
      <DialogHeader>
        <DialogTitle>Notifications</DialogTitle>
        <DialogDescription>{unread ? `${unread} unread` : "You're all caught up."}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap gap-2">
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
        <ul className="-mx-2 max-h-[60svh] divide-y overflow-y-auto">
          {items.map((n) => (
            <li key={n.id}>
              {n.actions?.length ? <ActionRow n={n} /> : null}
              <button
                type="button"
                onClick={() => open(n)}
                className="hover:bg-muted/60 focus-visible:bg-muted/60 flex w-full gap-2.5 rounded-md px-2 py-2.5 text-left outline-none"
              >
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-sm", !n.readAt && "font-medium")}>
                    {n.urgent && <span className="text-destructive mr-1 text-xs font-semibold uppercase">Urgent</span>}
                    {n.title}
                  </span>
                  {n.body && <span className="text-muted-foreground block text-sm">{n.body}</span>}
                  <span className="text-muted-foreground block text-xs">{timeAgo(n.createdAt)}</span>
                </span>
                {!n.readAt && <span className="sr-only">Unread</span>}
              </button>
            </li>
          ))}
        </ul>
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
    onSuccess: (a) => toast(a.action === "approve" ? (a.title === "OK" ? "OK'd" : "Approved") : "Denied"),
    onError: async (e) => {
      // Someone else already handled it: drop the buttons so they don't linger.
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) {
        await post(`/api/notifications/${n.id}/handled`).catch(() => undefined);
        toast("Already handled", "error");
      } else toast("Couldn't do that. Try again.", "error");
    },
    onSettled: () => {
      // Every list an approval can change (pickups, swaps, time cards, time off, call-outs).
      for (const k of ["notification", "shift_request", "shift", "time_card", "time_off", "coverage"]) qc.invalidateQueries({ queryKey: [k] });
    },
  });
  return (
    <div className="float-right flex gap-1.5 py-2 pl-2">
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
