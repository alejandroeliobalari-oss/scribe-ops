/**
 * Notices in the scribe portal (POR8): ones to acknowledge stay at the top of every portal
 * screen until the Scribe taps "I've read this"; others show once and can be dismissed.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { Check, FileText, Megaphone, X } from "lucide-react";
import type { MyNotice } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import { get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const DISMISSED = "roster.notices.dismissed";

export function PortalNotices() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: liveKey("notice", "mine"), queryFn: () => get<MyNotice[]>("/api/notices/mine") });
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(DISMISSED) ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  const ack = useMutation({
    mutationFn: (id: string) => post(`/api/notices/${id}/ack`),
    onSuccess: () => toast("Thanks, marked as read"),
    onSettled: () => qc.invalidateQueries({ queryKey: ["notice"] }),
  });
  const dismiss = (id: string) => {
    const next = [...dismissed, id].slice(-50);
    setDismissed(next);
    localStorage.setItem(DISMISSED, JSON.stringify(next));
  };
  const show = (q.data ?? []).filter((n) => (n.requireAck ? !n.acknowledgedAt : !dismissed.includes(n.id)));
  if (!show.length) return null;
  return (
    <div className="mb-4 space-y-3">
      {show.map((n) => (
        <section key={n.id} aria-labelledby={`notice-${n.id}`} className="border-primary/30 bg-primary/5 rounded-card border p-3">
          <div className="flex items-start gap-stack">
            <Megaphone className="text-primary mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1 space-y-1">
              <h2 id={`notice-${n.id}`} className="text-title-card font-semibold">{n.title}</h2>
              <p className="text-sm whitespace-pre-wrap">{n.body}</p>
              {n.document && (
                <Link to={`/library/${n.document.id}`} className="text-primary inline-flex items-center gap-inner text-sm font-medium underline-offset-2 hover:underline">
                  <FileText className="size-3.5" aria-hidden /> {n.document.title}
                </Link>
              )}
            </div>
            {!n.requireAck && (
              <Button variant="ghost" size="icon-sm" aria-label="Dismiss notice" onClick={() => dismiss(n.id)}>
                <X />
              </Button>
            )}
          </div>
          {n.requireAck && (
            <div className="mt-2 flex justify-end">
              <Button size="sm" onClick={() => ack.mutate(n.id)} disabled={ack.isPending}>
                <Check /> I've read this
              </Button>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
