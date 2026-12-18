/** Owned by workstream: AI assistant. Scribes due an LDA Request today, with send-now or compose fallback. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Mail, Send } from "lucide-react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { post } from "@/lib/api";
import { formatDate, useAssistantStatus, useLdaDue } from "./api";

export function LdaRequestsCard({ className }: { className?: string }) {
  const due = useLdaDue();
  const status = useAssistantStatus();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["scribe", "lda-due"] });
  const sendAll = useMutation({
    mutationFn: () => post<{ sent: number; skippedNoEmail: number; failed: number }>("/api/assistant/lda-requests/send"),
    onSuccess: refresh,
  });
  const markSent = useMutation({ mutationFn: (id: string) => post(`/api/assistant/lda-requests/${id}/mark-sent`), onSuccess: refresh });
  const connected = status.data?.googleConnected ?? false;
  const list = due.data ?? [];
  const toast = useToast();
  const emails = list.flatMap((s) => (s.personalEmail ? [s.personalEmail] : []));

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Last day available (LDA) requests due</CardTitle>
        <CardDescription>
          {connected ? "Sent automatically on weekday mornings." : "Gmail isn't connected, so send these by hand."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {due.isSuccess && list.length === 0 && <p className="text-muted-foreground">No LDA requests due today. Scribes show up here when it's time to confirm their last day.</p>}
        <ul className="divide-y">
          {list.map((s) => (
            <li key={s.scribeId} className="flex items-center justify-between gap-stack py-1.5">
              <div className="min-w-0">
                <div className="truncate font-medium">{s.name}</div>
                <div className="text-muted-foreground text-xs">
                  {s.reason === "before_lda" ? `LDA ${formatDate(s.lastDayAvailable)} is close` : s.lastSentAt ? `Last asked ${formatDate(s.lastSentAt)}` : "Never asked"}
                  {!s.personalEmail && <span className="text-warning-foreground"> · no personal email</span>}
                </div>
              </div>
              {!connected && s.composeUrl && (
                <Button asChild size="sm" variant="outline">
                  <a href={s.composeUrl} target="_blank" rel="noreferrer" onClick={() => markSent.mutate(s.scribeId)}>
                    <Mail /> Write in Gmail
                  </a>
                </Button>
              )}
            </li>
          ))}
        </ul>
        {connected && list.some((s) => s.personalEmail) && (
          <Button size="sm" onClick={() => sendAll.mutate()} loading={sendAll.isPending}>
            <Send /> Send all now
          </Button>
        )}
        {/* Round 2 FLO6: without Gmail, copy every address at once for one email in your own mail. */}
        {!connected && emails.length > 1 && (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await navigator.clipboard.writeText(emails.join(", "));
              toast(`Copied ${emails.length} emails.`);
            }}
          >
            <Copy /> Copy all {emails.length} emails
          </Button>
        )}
        {sendAll.data && (
          <p className="text-muted-foreground text-xs">
            Sent {sendAll.data.sent}
            {sendAll.data.failed ? `, ${sendAll.data.failed} failed` : ""}
            {sendAll.data.skippedNoEmail ? `, ${sendAll.data.skippedNoEmail} without a personal email` : ""}.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
