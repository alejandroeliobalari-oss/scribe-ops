/**
 * The bell: in-app notifications for Admins and Scribes (Ale chose in-app only, 2026-12-17).
 * Live sync refetches on every "notification" event; each user only ever loads their own.
 */
import { useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck } from "lucide-react";
import type { NotificationList, NotificationView } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/empty-state";
import { timeAgo } from "@/components/assistant/api";
import { get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

export const useNotifications = () =>
  useQuery({ queryKey: liveKey("notification", "mine"), queryFn: () => get<NotificationList>("/api/notifications"), refetchInterval: 5 * 60_000 });

export function NotificationBell({ className }: { className?: string }) {
  const q = useNotifications();
  const [open, setOpen] = useState(false);
  const unread = q.data?.unread ?? 0;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        className={cn("relative", className)}
        onClick={() => setOpen(true)}
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        title="Notifications"
      >
        <Bell />
        {unread > 0 && (
          <span className="bg-destructive absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[0.625rem] leading-none font-semibold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} className="sm:max-w-md">
        <NotificationPanel items={q.data?.items ?? []} unread={unread} onClose={() => setOpen(false)} />
      </Dialog>
    </>
  );
}

function NotificationPanel({ items, unread, onClose }: { items: NotificationView[]; unread: number; onClose: () => void }) {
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
      {unread > 0 && (
        <Button variant="outline" size="sm" onClick={() => readAll.mutate()} disabled={readAll.isPending}>
          <CheckCheck /> Mark all read
        </Button>
      )}
      {items.length === 0 ? (
        <EmptyState icon={Bell} title="No notifications yet">
          Pickup requests, posted shifts, time-off requests and schedule changes show up here.
        </EmptyState>
      ) : (
        <ul className="-mx-2 max-h-[60svh] divide-y overflow-y-auto">
          {items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => open(n)}
                className="hover:bg-muted/60 focus-visible:bg-muted/60 flex w-full gap-2.5 rounded-md px-2 py-2.5 text-left outline-none"
              >
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-sm", !n.readAt && "font-medium")}>{n.title}</span>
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
